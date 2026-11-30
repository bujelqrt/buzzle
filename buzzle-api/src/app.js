import { once } from "node:events";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import express from "express";
import rateLimit from "express-rate-limit";
import { config } from "./config.js";
import { AppError, HTTP_STATUS, errorBody, toAppError } from "./errors.js";
import { PLATFORM_INFO, PLATFORMS, detectPlatform, isShortLinkHost } from "./platforms.js";
import { adapters } from "./adapters/index.js";
import { getToken, getTokenOfKind, issueToken } from "./tokens.js";
import { fetchFollowingAllowed } from "./net.js";
import { acquireSlot, acquireStreamSlot, withFfmpeg } from "./limit.js";
import * as igScraper from "./scrapers/ig.js";
import * as ytScraper from "./scrapers/yt.js";
import * as soundcloudScraper from "./scrapers/soundcloud.js";
import * as bilibiliScraper from "./scrapers/bilibili.js";
import { cacheGet, cacheSet } from "./resolve-cache.js";
import { logApiEvent } from "./logger.js";
import { createOpsRouter } from "./ops.js";
import { startHealthCron } from "./health.js";
import {
  assertBrowserRequest,
  assertNotBanned,
  banIp,
  clientIp,
  issueSessionToken,
  recordStrike,
  uaHash,
  verifySessionToken,
  verifyTurnstile,
} from "./anti-scrape.js";
import {
  REFERERS,
  contentDisposition,
  dimensionOrNull,
  downloadFilename,
  durationOrNull,
  intOrNull,
  normalizeHashtags,
  normalizeSourceUrl,
  postTypeOf,
  proxyUrl,
  sanitizeText,
  sourceId,
  toIso,
} from "./metadata.js";

const THUMB_MAX_BYTES = 3 * 1024 * 1024;

const RANGE_SINGLE = /^bytes=(\d*)-(\d*)$/;

// Hanya satu rentang yang diterima, dalam tiga bentuk:
//   "bytes=a-b"  rentang tertutup
//   "bytes=a-"   dari a sampai akhir file (dipakai Chrome Android saat mulai)
//   "bytes=-n"   n byte terakhir (dipakai saat seek ke belakang)
// Multi-range, format salah, a > b, dan suffix 0 ditolak.
function parseSingleRange(header) {
  if (header === undefined || header === null) return null;
  const match = RANGE_SINGLE.exec(String(header).trim());
  if (!match) return { invalid: true };
  const rawStart = match[1];
  const rawEnd = match[2];
  if (!rawStart && !rawEnd) return { invalid: true };

  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { invalid: true };
    return { suffix };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start)) return { invalid: true };
  if (!rawEnd) return { start, end: null };
  const end = Number(rawEnd);
  if (!Number.isSafeInteger(end) || start > end) return { invalid: true };
  return { start, end };
}

// Bentuk Range yang diteruskan ke CDN, sesuai bentuk yang diminta klien.
function rangeHeaderValue(range) {
  if (range.suffix) return `bytes=-${range.suffix}`;
  if (range.end === null) return `bytes=${range.start}-`;
  return `bytes=${range.start}-${range.end}`;
}

const MIME = {
  mp4: "video/mp4",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  webm: "video/webm",
  mov: "video/quicktime",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  gif: "image/gif",
  zip: "application/zip",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
  pdf: "application/pdf",
  apk: "application/vnd.android.package-archive",
  txt: "text/plain; charset=utf-8",
  json: "application/json",
  tar: "application/x-tar",
  gz: "application/gzip",
};

function log(req, event, platform, status, ms, reason) {
  // Tidak pernah mencatat URL lengkap, cookie, atau token.
  logApiEvent({
    event,
    platform,
    status,
    ms,
    ip: req ? clientIp(req) : "-",
    ua: req ? req.get("user-agent") : "-",
    reason,
  });
}

function internalReason(error) {
  const message = String(error?.message || "");
  const status = message.match(/HTTP\s+(\d{3})/i);
  if (status) return `fetch_status_${status[1]}`;
  if (/parse|json|unexpected token|gagal membaca/i.test(message)) return "parse_error";
  if (/tidak memuat|tidak tersedia|tidak ada media|no video|media kosong/i.test(message)) {
    return "no_video_data";
  }
  if (/timeout|timed out|abort/i.test(message)) return "timeout";
  if (/ffmpeg|spawn/i.test(message)) return "ffmpeg_error";
  if (/fetch failed|econn|enotfound|network/i.test(message)) return "fetch_error";
  return "internal_error";
}

async function headSize(platform, item) {
  const url = item?.source?.url;
  if (!url || item.source.kind !== "url") return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  timer.unref?.();
  try {
    const { response } = await fetchFollowingAllowed(url, {
      allowlist: PLATFORMS[platform].media,
      referer: item.source.referer || REFERERS[platform],
      headers: item.source.headers,
      method: "HEAD",
      signal: controller.signal,
    });
    if (!response.ok && response.status !== 206) {
      await response.body?.cancel();
      return null;
    }
    const contentType = String(response.headers.get("content-type") || "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (item.type === "file") {
      if (contentType === "text/html") {
        await response.body?.cancel();
        return null;
      }
    } else {
      const expected =
        item.type === "image" ? "image/" : item.type === "audio" ? "audio/" : "video/";
      if (!contentType.startsWith(expected)) {
        await response.body?.cancel();
        return null;
      }
    }
    const length = Number(response.headers.get("content-length")) || 0;
    try {
      await response.body?.cancel();
    } catch {
      /* abaikan */
    }
    return length > 0 ? length : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fillMissingSizes(items, platform) {
  const targets = items
    .filter((item) => item?.source?.kind === "url" && !(Number(item.size) > 0))
    .slice(0, 3);
  if (!targets.length) return;
  let timer;
  await Promise.race([
    Promise.allSettled(
      targets.map(async (item) => {
        const size = await headSize(platform, item);
        if (size) item.size = size;
      })
    ),
    new Promise((resolve) => {
      timer = setTimeout(resolve, 3000);
      timer.unref?.();
    }),
  ]);
  clearTimeout(timer);
}

function withItems(meta, platform, sourceUrl, ip = "", uah = "") {
  const title = sanitizeText(meta.title, 300);
  const description = sanitizeText(meta.description, 2000);
  const id = sourceId(platform, sourceUrl);
  let imageIndex = 0;
  let videoIndex = 0;
  const items = (meta.items || []).map((item, index) => {
    const type = ["video", "audio", "image", "file"].includes(item.type) ? item.type : "video";
    if (type === "image") imageIndex += 1;
    if (type === "video") videoIndex += 1;
    let label = sanitizeText(item.label, 80);
    if (!label) {
      if (type === "image") label = `Gambar ${imageIndex}`;
      else if (type === "video") label = videoIndex > 1 ? `Video ${videoIndex}` : "Video";
      else if (type === "file") label = "File";
      else label = "Audio";
    }
    const ext = sanitizeText(item.ext, 10).toLowerCase() || "bin";
    const size = Number(item.size) > 0 ? Math.floor(Number(item.size)) : null;
    return {
      type,
      label,
      quality: sanitizeText(item.quality, 20) || "original",
      width: dimensionOrNull(item.width),
      height: dimensionOrNull(item.height),
      ext,
      size,
      token: issueToken({
        kind: "download",
        platform,
        title,
        id,
        ext,
        source: item.source,
        index: index + 1,
        ip,
        uah,
      }),
      // Stream untuk video/audio langsung dari CDN, serta audio SoundCloud.
      ...(((type === "video" || type === "audio") && item.source?.kind === "url") ||
      (type === "audio" && item.source?.kind === "soundcloud")
        ? {
            streamToken: issueToken({
              kind: "stream",
              platform,
              title,
              id,
              ext,
              source: item.source,
              index: index + 1,
              ip,
            }),
          }
        : {}),
    };
  });

  const musicTitle = sanitizeText(meta.music?.title, 200);
  const musicAuthor = sanitizeText(meta.music?.author, 200);

  return {
    ok: true,
    platform,
    sourceUrl,
    postType: postTypeOf(items),
    title,
    description,
    hashtags: normalizeHashtags(meta.hashtags, `${title}\n${description}`),
    author: {
      name: sanitizeText(meta.author?.name, 100),
      username: sanitizeText(meta.author?.username, 100),
      avatar: proxyUrl(platform, meta.author?.avatar, ip),
    },
    thumbnail: proxyUrl(platform, meta.thumbnail, ip),
    duration: durationOrNull(meta.duration),
    publishedAt: toIso(meta.publishedAt),
    stats: {
      views: intOrNull(meta.stats?.views),
      likes: intOrNull(meta.stats?.likes),
      comments: intOrNull(meta.stats?.comments),
      shares: intOrNull(meta.stats?.shares),
    },
    music:
      musicTitle || musicAuthor
        ? { title: musicTitle, author: musicAuthor }
        : null,
    items,
  };
}

function raceAbort(promise, signal) {
  if (signal.aborted) return Promise.reject(new AppError("INTERNAL"));
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(new AppError("INTERNAL")), { once: true });
    }),
  ]);
}

function makeDeadline(ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  timer.unref?.();
  return {
    signal: controller.signal,
    abort() {
      controller.abort();
    },
    done() {
      clearTimeout(timer);
    },
  };
}

async function streamTo(res, body, maxBytes, controller) {
  let total = 0;
  try {
    for await (const chunk of body) {
      total += chunk.length;
      if (total > maxBytes) {
        controller.abort();
        throw new AppError("TOO_LARGE");
      }
      if (!res.write(chunk)) {
        // Jangan menunggu "drain" saja: kalau klien memutus koneksi saat
        // buffer penuh, event itu tidak pernah datang dan handler menggantung
        // selamanya (slot concurrency ikut bocor).
        await Promise.race([
          once(res, "drain"),
          once(res, "close"),
          once(controller.signal, "abort"),
        ]);
        if (res.destroyed) throw new Error("client closed");
      }
    }
    res.end();
  } catch (error) {
    res.destroy();
    throw error;
  }
}

async function openSource(entry, signal) {
  const source = entry.source;
  if (!source) throw new AppError("INTERNAL");

  if (source.kind === "buffer") {
    return {
      body: Readable.from(source.buffer),
      contentLength: source.buffer.length,
      contentType: MIME[entry.ext] || "application/octet-stream",
      encoded: false,
    };
  }

  if (source.kind === "url") {
    const { response } = await fetchFollowingAllowed(source.url, {
      allowlist: PLATFORMS[entry.platform].media,
      referer: source.referer,
      headers: source.headers,
      signal,
    });
    if ((!response.ok && response.status !== 206) || !response.body) {
      try {
        await response.body?.cancel();
      } catch {
        /* abaikan */
      }
      throw new AppError(response.status === 404 ? "PRIVATE" : "BLOCKED");
    }
    return {
      body: Readable.fromWeb(response.body),
      contentLength: Number(response.headers.get("content-length")) || 0,
      contentType: response.headers.get("content-type") || MIME[entry.ext] || "application/octet-stream",
      encoded: Boolean(response.headers.get("content-encoding")),
    };
  }

  if (source.kind === "youtube") {
    const buffer = await raceAbort(
      withFfmpeg(() =>
        ytScraper.downloadInfo(source, Number(source.maxBytes) || config.maxDownloadBytes)
      ),
      signal
    );
    return {
      body: Readable.from(buffer),
      contentLength: buffer.length,
      contentType: "video/mp4",
      encoded: false,
    };
  }

  if (source.kind === "ffmpeg-ig") {
    const buffer = await raceAbort(
      withFfmpeg(() => igScraper.downloadMedia(source.item, config.maxDownloadBytes)),
      signal
    );
    return {
      body: Readable.from(buffer),
      contentLength: buffer.length,
      contentType: "video/mp4",
      encoded: false,
    };
  }

  if (source.kind === "soundcloud") {
    const result = await raceAbort(
      soundcloudScraper.downloadAudio(
        source,
        Number(source.maxBytes) || config.maxDownloadBytes,
        signal
      ),
      signal
    );
    return {
      body: Readable.from(result.buffer),
      contentLength: result.buffer.length,
      contentType: result.mimeType || "audio/mp4",
      encoded: false,
    };
  }

  if (source.kind === "bilibili") {
    const muxed = await raceAbort(
      withFfmpeg(() =>
        bilibiliScraper.downloadAndMux(
          source,
          Number(source.maxBytes) || config.maxDownloadBytes,
          signal
        )
      ),
      signal
    );
    return {
      body: muxed.body,
      contentLength: muxed.contentLength,
      contentType: "video/mp4",
      encoded: false,
      cleanup: muxed.cleanup,
    };
  }

  throw new AppError("INTERNAL");
}

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");

  app.use(express.json({ limit: "8kb" }));
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });

  const resolveLimiter = rateLimit({
    windowMs: config.rateLimitWindowMs,
    limit: config.rateLimitResolve,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      recordStrike(clientIp(req), "rate_resolve");
      res.status(429).json(errorBody("RATE_LIMITED"));
    },
  });

  const downloadLimiter = rateLimit({
    windowMs: config.rateLimitWindowMs,
    limit: config.rateLimitDownload,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      recordStrike(clientIp(req), "rate_download");
      res.status(429).json(errorBody("RATE_LIMITED"));
    },
  });

  const sessionLimiter = rateLimit({
    windowMs: config.rateLimitWindowMs,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      recordStrike(clientIp(req), "rate_session");
      res.status(429).json(errorBody("RATE_LIMITED"));
    },
  });

  // Preview memicu banyak request Range saat seek, jadi longgar dan terpisah.
  const streamLimiter = rateLimit({
    windowMs: config.rateLimitWindowMs,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json(errorBody("RATE_LIMITED")),
  });

  // 1) Honeypot: link tersembunyi <a href="/api/feed" style="display:none" aria-hidden="true">
  // Hanya scraper/crawler yang menelusuri tautan ini -> langsung ban IP 6 jam.
  app.all("/api/feed", (req, res) => {
    const ip = clientIp(req);
    banIp(ip, undefined, "honeypot_feed");
    log(req, "honeypot", "feed", "BANNED", 0, "honeypot_feed");
    res.status(403).json(errorBody("BLOCKED"));
  });

  // 2) Handshake sesi browser untuk mencegah direct fetch / headless burst.
  // POST /api/session memverifikasi Turnstile di latar belakang agar /api/resolve 0ms delay.
  app.post("/api/session", sessionLimiter, async (req, res) => {
    const started = Date.now();
    try {
      assertBrowserRequest(req, { requireCors: true, requireOrigin: true, requireFetchMetadata: true });
      await verifyTurnstile(req, "resolve");
      const session = issueSessionToken(req, res, { verified: true });
      res.setHeader("Cache-Control", "no-store");
      res.json({ ok: true, ...session });
    } catch (error) {
      const appError = toAppError(error);
      log(req, "session", "auth", appError.code, Date.now() - started, appError.reason);
      res.status(HTTP_STATUS[appError.code]).json(errorBody(appError.code));
    }
  });

  app.get("/api/session", sessionLimiter, (req, res) => {
    const started = Date.now();
    try {
      const session = issueSessionToken(req, res, { verified: false });
      res.setHeader("Cache-Control", "no-store");
      res.json({ ok: true, ...session });
    } catch (error) {
      const appError = toAppError(error);
      log(req, "session", "auth", appError.code, Date.now() - started, appError.reason);
      res.status(HTTP_STATUS[appError.code]).json(errorBody(appError.code));
    }
  });

  app.post("/api/resolve", resolveLimiter, async (req, res) => {
    const started = Date.now();
    let platform = "unknown";
    let status = "OK";
    let reason = null;
    let release = null;

    try {
      const ip = clientIp(req);
      assertBrowserRequest(req, { requireCors: true, requireOrigin: true, requireFetchMetadata: true });
      const raw = req.body?.url;
      const input = typeof raw === "string" ? raw.trim() : "";
      const sessionInfo = verifySessionToken(req, input);
      if (!sessionInfo.verified) {
        await verifyTurnstile(req, "resolve");
      }

      if (!input || input.length > 500) throw new AppError("INVALID_URL");

      let parsed;
      try {
        parsed = new URL(input);
      } catch {
        throw new AppError("INVALID_URL");
      }
      if (parsed.protocol !== "https:") throw new AppError("INVALID_URL");

      const detected = detectPlatform(input);
      if (!detected) throw new AppError("UNSUPPORTED");
      platform = detected;
      if (!config.enabledPlatforms.has(detected)) throw new AppError("UNSUPPORTED");

      release = acquireSlot();

      const deadline = makeDeadline(config.resolveTimeoutMs);
      try {
        // Validasi redirect pada URL input. Untuk link pendek, URL final
        // dipakai agar scraper tidak mengikuti redirect sendiri.
        const probe = await raceAbort(
          fetchFollowingAllowed(input, {
            allowlist: PLATFORMS[platform].hosts,
            signal: deadline.signal,
            probe: true,
          }),
          deadline.signal
        );

        const target = isShortLinkHost(parsed.hostname) ? probe.url : input;
        const normalized = normalizeSourceUrl(target) || target;
        if (!detectPlatform(normalized) || detectPlatform(normalized) !== platform) {
          throw new AppError("BLOCKED");
        }

        let meta = cacheGet(normalized);
        if (!meta) {
          meta = await raceAbort(adapters[platform].resolve(target), deadline.signal);
          if (!meta || !Array.isArray(meta.items) || meta.items.length === 0) {
            throw new AppError("PRIVATE");
          }
          await fillMissingSizes(meta.items || [], platform);
          cacheSet(normalized, meta);
        }
        const payload = withItems(meta, platform, normalized, ip, uaHash(req.get("user-agent")));
        res.json(payload);
      } finally {
        deadline.done();
      }
    } catch (error) {
      const appError = toAppError(error);
      status = appError.code;
      if (!res.headersSent) {
        res.status(HTTP_STATUS[appError.code]).json(errorBody(appError.code));
      }
      if (status === "INTERNAL") reason = internalReason(error);
      else if (appError.reason) reason = appError.reason;
    } finally {
      release?.();
      log(req, "resolve", platform, status, Date.now() - started, reason);
    }
  });

  app.get("/api/thumb", async (req, res) => {
    const started = Date.now();
    let platform = "unknown";
    let status = "OK";
    let reason = null;
    let deadline = null;
    try {
      const ip = clientIp(req);
      assertNotBanned(ip);
      const entry = getToken(String(req.query.token || ""));
      if (!entry || entry.kind !== "thumb") throw new AppError("INVALID_URL");
      if (entry.ip && entry.ip !== ip) throw new AppError("BLOCKED");
      platform = entry.platform;
      if (!PLATFORMS[platform]) throw new AppError("BLOCKED");

      deadline = makeDeadline(10_000);
      const { response } = await fetchFollowingAllowed(entry.url, {
        allowlist: PLATFORMS[platform].media,
        referer: entry.referer || REFERERS[platform],
        signal: deadline.signal,
      });
      if (!response.ok || !response.body) {
        try {
          await response.body?.cancel();
        } catch {
          /* abaikan */
        }
        throw new AppError("BLOCKED");
      }
      const contentType = String(response.headers.get("content-type") || "")
        .split(";")[0]
        .trim()
        .toLowerCase();
      if (!contentType.startsWith("image/")) {
        try {
          await response.body.cancel();
        } catch {
          /* abaikan */
        }
        throw new AppError("BLOCKED");
      }
      const contentLength = Number(response.headers.get("content-length")) || 0;
      if (contentLength > THUMB_MAX_BYTES) {
        try {
          await response.body.cancel();
        } catch {
          /* abaikan */
        }
        throw new AppError("TOO_LARGE");
      }

      res.status(200);
      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "private, max-age=600");
      if (contentLength > 0) res.setHeader("Content-Length", String(contentLength));
      await streamTo(
        res,
        Readable.fromWeb(response.body),
        THUMB_MAX_BYTES,
        deadline
      );
    } catch (error) {
      const appError = toAppError(error);
      status = appError.code;
      if (!res.headersSent) {
        res.status(HTTP_STATUS[appError.code]).json(errorBody(appError.code));
      } else {
        res.destroy();
      }
      if (status === "INTERNAL") reason = internalReason(error);
      else if (appError.reason) reason = appError.reason;
    } finally {
      deadline?.done();
      log(req, "thumb", platform, status, Date.now() - started, reason);
    }
  });

  app.get("/api/stream", streamLimiter, async (req, res) => {
    const started = Date.now();
    let platform = "unknown";
    let status = "OK";
    let release = null;
    let controller = null;
    let timer = null;
    let onClose = null;

    try {
      const ip = clientIp(req);
      assertNotBanned(ip);
      const entry = getTokenOfKind(String(req.query.token || ""), "stream");
      if (!entry) throw new AppError("INVALID_URL");
      if (entry.ip && entry.ip !== ip) throw new AppError("BLOCKED");
      platform = entry.platform;
      const meta = PLATFORMS[platform];
      if (!meta) throw new AppError("BLOCKED");
      const source = entry.source;
      // Token stream untuk sumber CDN langsung atau audio SoundCloud.
      if (!source || (source.kind !== "url" && source.kind !== "soundcloud")) {
        throw new AppError("INVALID_URL");
      }

      const range = parseSingleRange(req.get("range"));
      if (range?.invalid) {
        res.setHeader("Accept-Ranges", "bytes");
        throw new AppError("RANGE_INVALID");
      }

      release = acquireStreamSlot();

      controller = new AbortController();
      timer = setTimeout(() => controller.abort(), config.downloadTimeoutMs);
      timer.unref?.();
      // Client menutup koneksi (seek/pause/tutup tab): hentikan upstream dan
      // lepaskan slot lewat finally.
      onClose = () => {
        if (!res.writableEnded) {
          status = "ABORTED";
          controller.abort();
        }
      };
      res.on("close", onClose);

      const filename = downloadFilename(
        entry.title,
        entry.platform,
        entry.id || "media",
        entry.ext
      );
      const fallbackBase =
        `${entry.platform}-${entry.id || "media"}`
          .normalize("NFKD")
          .replace(/[^\x20-\x7E]/g, "")
          .replace(/["\\]/g, "")
          .trim() || "stream";

      if (source.kind === "soundcloud") {
        const result = await raceAbort(
          soundcloudScraper.downloadAudio(
            source,
            Number(source.maxBytes) || config.maxDownloadBytes,
            controller.signal
          ),
          controller.signal
        );
        const buf = result.buffer;
        const totalSize = buf.length;
        if (totalSize > config.maxDownloadBytes) throw new AppError("TOO_LARGE");

        let start = 0;
        let end = totalSize - 1;
        let partial = false;
        if (range) {
          if (range.suffix) {
            if (totalSize === 0) {
              status = "RANGE_INVALID";
              res.status(HTTP_STATUS.RANGE_INVALID);
              res.setHeader("Accept-Ranges", "bytes");
              res.setHeader("Content-Range", `bytes */${totalSize}`);
              res.json(errorBody("RANGE_INVALID"));
              return;
            }
            start = Math.max(0, totalSize - range.suffix);
            end = totalSize - 1;
          } else {
            start = range.start;
            end = range.end === null ? totalSize - 1 : Math.min(range.end, totalSize - 1);
            if (start >= totalSize || start > end) {
              status = "RANGE_INVALID";
              res.status(HTTP_STATUS.RANGE_INVALID);
              res.setHeader("Accept-Ranges", "bytes");
              res.setHeader("Content-Range", `bytes */${totalSize}`);
              res.json(errorBody("RANGE_INVALID"));
              return;
            }
          }
          partial = true;
        }

        const slice = partial ? buf.subarray(start, end + 1) : buf;
        res.status(partial ? 206 : 200);
        res.setHeader("Content-Type", result.mimeType || "audio/mp4");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader(
          "Content-Disposition",
          contentDisposition(filename, `${fallbackBase}.${entry.ext || "m4a"}`, "inline")
        );
        res.setHeader("Cache-Control", "no-store");
        if (partial) {
          res.setHeader("Content-Range", `bytes ${start}-${end}/${totalSize}`);
        }
        res.setHeader("Content-Length", String(slice.length));
        res.end(slice);
        return;
      }

      // Header adapter (mis. Cookie TikTok) tetap dipakai seperti jalur
      // download; Range hanya ditambahkan di atasnya.
      const upstreamHeaders = { ...(source.headers || {}) };
      if (range) upstreamHeaders.Range = rangeHeaderValue(range);

      const { response } = await fetchFollowingAllowed(source.url, {
        allowlist: meta.media,
        referer: source.referer,
        headers: upstreamHeaders,
        signal: controller.signal,
      });

      if (response.status === 416) {
        try {
          await response.body?.cancel();
        } catch {
          /* abaikan */
        }
        const contentRange = response.headers.get("content-range");
        status = "RANGE_INVALID";
        res.status(HTTP_STATUS.RANGE_INVALID);
        res.setHeader("Accept-Ranges", "bytes");
        if (contentRange) res.setHeader("Content-Range", contentRange);
        res.json(errorBody("RANGE_INVALID"));
        return;
      }

      if ((response.status !== 200 && response.status !== 206) || !response.body) {
        try {
          await response.body?.cancel();
        } catch {
          /* abaikan */
        }
        throw new AppError(response.status === 404 ? "PRIVATE" : "BLOCKED");
      }

      const contentLength = Number(response.headers.get("content-length")) || 0;
      const encoded = Boolean(response.headers.get("content-encoding"));
      if (response.status === 200 && contentLength > config.maxDownloadBytes) {
        try {
          await response.body?.cancel();
        } catch {
          /* abaikan */
        }
        throw new AppError("TOO_LARGE");
      }

      res.status(response.status === 206 ? 206 : 200);
      res.setHeader(
        "Content-Type",
        response.headers.get("content-type") ||
          MIME[entry.ext] ||
          "application/octet-stream"
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader(
        "Content-Disposition",
        contentDisposition(filename, `${fallbackBase}.${entry.ext || "bin"}`, "inline")
      );
      res.setHeader("Cache-Control", "no-store");
      if (response.status === 206) {
        const contentRange = response.headers.get("content-range");
        if (!contentRange) throw new AppError("INTERNAL");
        res.setHeader("Content-Range", contentRange);
      }
      if (contentLength > 0 && !encoded) {
        res.setHeader("Content-Length", String(contentLength));
      }

      // Pipe langsung tanpa menampung body di RAM. pipeline ikut berhenti
      // saat client memutus koneksi (res close) atau signal dibatalkan.
      let total = 0;
      const guard = new Transform({
        transform(chunk, _encoding, callback) {
          total += chunk.length;
          if (total > config.maxDownloadBytes) {
            callback(new AppError("TOO_LARGE"));
            return;
          }
          callback(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(response.body), guard, res, {
        signal: controller.signal,
      });
    } catch (error) {
      const appError = toAppError(error);
      if (status !== "ABORTED") status = appError.code;
      if (!res.headersSent) {
        res.status(HTTP_STATUS[appError.code]).json(errorBody(appError.code));
      } else {
        res.destroy();
      }
    } finally {
      if (onClose) res.off("close", onClose);
      if (timer) clearTimeout(timer);
      release?.();
      log(req, "stream", platform, status, Date.now() - started);
    }
  });

  app.get("/api/download", downloadLimiter, async (req, res) => {
    const started = Date.now();
    let platform = "unknown";
    let status = "OK";
    let reason = null;
    let release = null;
    let deadline = null;
    let opened = null;

    try {
      const ip = clientIp(req);
      assertBrowserRequest(req, { requireCors: false, requireOrigin: true, requireFetchMetadata: true });
      const entry = getTokenOfKind(String(req.query.token || ""), "download");
      if (!entry) throw new AppError("INVALID_URL");
      if (entry.ip && entry.ip !== ip) throw new AppError("BLOCKED");
      if (entry.uah && entry.uah !== uaHash(req.get("user-agent"))) throw new AppError("BLOCKED");
      platform = entry.platform;

      release = acquireSlot();
      deadline = makeDeadline(config.downloadTimeoutMs);
      res.on("close", () => {
        if (!res.writableEnded) deadline?.abort();
        // Jaring pengaman: koneksi klien berakhir = slot harus kembali,
        // walau pengiriman body masih menggantung. release() idempoten.
        release?.();
      });

      opened = await openSource(entry, deadline.signal);
      if (opened.contentLength > config.maxDownloadBytes) {
        try {
          await opened.body.destroy?.();
        } catch {
          /* abaikan */
        }
        throw new AppError("TOO_LARGE");
      }

      res.status(200);
      res.setHeader("Content-Type", opened.contentType);
      const filename = downloadFilename(
        entry.title,
        entry.platform,
        entry.id || "media",
        entry.ext
      );
      const fallbackBase = `${entry.platform}-${entry.id || "media"}`
        .normalize("NFKD")
        .replace(/[^\x20-\x7E]/g, "")
        .replace(/["\\]/g, "")
        .trim() || "download";
      res.setHeader(
        "Content-Disposition",
        contentDisposition(filename, `${fallbackBase}.${entry.ext || "bin"}`)
      );
      res.setHeader("Cache-Control", "no-store");
      if (opened.contentLength > 0 && !opened.encoded) {
        res.setHeader("Content-Length", String(opened.contentLength));
      }

      await streamTo(res, opened.body, config.maxDownloadBytes, deadline);
    } catch (error) {
      const appError = toAppError(error);
      status = appError.code;
      if (!res.headersSent) {
        res.status(HTTP_STATUS[appError.code]).json(errorBody(appError.code));
      } else {
        res.destroy();
      }
      if (status === "INTERNAL") reason = internalReason(error);
      else if (appError.reason) reason = appError.reason;
    } finally {
      opened?.body?.destroy?.();
      opened?.cleanup?.();
      deadline?.done?.();
      release?.();
      log(req, "download", platform, status, Date.now() - started, reason);
    }
  });

  app.get("/api/platforms", (_req, res) => {
    res.setHeader("Cache-Control", "public, max-age=60");
    res.json({
      platforms: PLATFORM_INFO.map(({ id, name }) => ({
        id,
        name,
        enabled: config.enabledPlatforms.has(id),
      })),
    });
  });

  app.use("/api/ops", createOpsRouter());
  startHealthCron();

  app.use((_req, res) => {
    res.status(404).json(errorBody("INVALID_URL"));
  });

  app.use((error, _req, res, _next) => {
    if (res.headersSent) return res.destroy();
    const code =
      error?.type === "entity.parse.failed" || error?.type === "entity.too.large"
        ? "INVALID_URL"
        : "INTERNAL";
    res.status(HTTP_STATUS[code]).json(errorBody(code));
  });

  return app;
}
