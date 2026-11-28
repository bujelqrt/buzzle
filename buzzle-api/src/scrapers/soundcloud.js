const HOME_URL = "https://soundcloud.com/";
const RESOLVE_URL = "https://api-v2.soundcloud.com/resolve";
const TRACK_URL = "https://api-v2.soundcloud.com/tracks/";
const SEARCH_URL = "https://api-v2.soundcloud.com/search/tracks";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const DEFAULT_MAX_AUDIO_BYTES = 64 * 1024 * 1024;
const CLIENT_ID_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_HLS_SEGMENTS = 600;
const FETCH_TIMEOUT_MS = 30_000;

const ASSET_PATTERN = /https:\/\/a-v2\.sndcdn\.com\/assets\/[^"'\s]+\.js/g;
const CLIENT_ID_PATTERN = /client_id["']?\s*[:=]\s*["']?([A-Za-z0-9]{32})/;
const EXT_MAP_PATTERN = /URI="([^"]+)"/;

class InvalidClientIdError extends Error {
  constructor() {
    super("client_id SoundCloud sudah tidak valid");
    this.name = "InvalidClientIdError";
  }
}

let cachedClientId = "";
let cachedClientIdExp = 0;
let inflightClientId = null;

// Cache audio sementara di RAM (maks 3 track, TTL 5 menit) agar seek Range pada
// preview /api/stream dan klik Download sesudahnya instan tanpa unduh ulang.
const AUDIO_CACHE_TTL_MS = 5 * 60 * 1000;
const AUDIO_CACHE_MAX = 3;
const audioCache = new Map();
const inflightAudio = new Map();

function getCachedAudio(key, maxBytes) {
  if (!key) return null;
  const entry = audioCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.exp) {
    audioCache.delete(key);
    return null;
  }
  if (entry.value.buffer.length > maxBytes) return null;
  audioCache.delete(key);
  audioCache.set(key, entry);
  return entry.value;
}

function setCachedAudio(key, value) {
  if (!key || !value?.buffer?.length) return;
  audioCache.delete(key);
  while (audioCache.size >= AUDIO_CACHE_MAX) {
    audioCache.delete(audioCache.keys().next().value);
  }
  audioCache.set(key, { value, exp: Date.now() + AUDIO_CACHE_TTL_MS });
}

function combineSignals(signal, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
  timer.unref?.();

  const onAbort = () => controller.abort(signal?.reason || new Error("aborted"));
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }

  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    },
  };
}

async function readLimitedBuffer(response, maxBytes) {
  if (!response.body) return Buffer.alloc(0);
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      try {
        await response.body.cancel();
      } catch {
        /* abaikan */
      }
      throw new Error(`ukuran audio melebihi batas ${Math.round(maxBytes / (1024 * 1024))} MB`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}

async function getBody(endpoint, referer = HOME_URL, signal, maxBytes = MAX_RESPONSE_BYTES) {
  const { signal: combined, cleanup } = combineSignals(signal, FETCH_TIMEOUT_MS);
  try {
    const headers = {
      "User-Agent": BROWSER_UA,
      Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
    };
    if (referer) headers.Referer = referer;

    const response = await fetch(endpoint, { headers, signal: combined });
    const body = await readLimitedBuffer(response, maxBytes);
    return { body, status: response.status };
  } finally {
    cleanup();
  }
}

async function discoverClientID(signal) {
  const { body, status } = await getBody(HOME_URL, HOME_URL, signal);
  if (status !== 200) {
    throw new Error(`halaman SoundCloud membalas HTTP ${status}`);
  }
  const html = body.toString("utf8");
  const direct = CLIENT_ID_PATTERN.exec(html);
  if (direct) return direct[1];

  const assets = [...new Set(html.match(ASSET_PATTERN) || [])];
  if (!assets.length) {
    throw new Error("bundle JavaScript SoundCloud tidak ditemukan");
  }

  const localAbort = new AbortController();
  const onParentAbort = () => localAbort.abort();
  if (signal) {
    if (signal.aborted) localAbort.abort();
    else signal.addEventListener("abort", onParentAbort, { once: true });
  }

  let found = "";
  let cursor = 0;
  const workerCount = Math.min(4, assets.length);

  async function worker() {
    while (!found && !localAbort.signal.aborted) {
      const idx = cursor++;
      if (idx >= assets.length) return;
      try {
        const res = await getBody(assets[idx], HOME_URL, localAbort.signal);
        if (res.status !== 200) continue;
        const match = CLIENT_ID_PATTERN.exec(res.body.toString("utf8"));
        if (match && !found) {
          found = match[1];
          localAbort.abort();
          return;
        }
      } catch {
        /* abaikan bundle gagal atau dibatalkan setelah ketemu */
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  } finally {
    if (signal) signal.removeEventListener("abort", onParentAbort);
  }

  if (!found) {
    throw new Error("client_id SoundCloud tidak ditemukan pada bundle JavaScript");
  }
  return found;
}

export async function getClientID(refresh = false, signal) {
  if (!refresh && cachedClientId && Date.now() < cachedClientIdExp) {
    return cachedClientId;
  }
  if (!refresh && inflightClientId) {
    return inflightClientId;
  }

  const job = discoverClientID(signal)
    .then((cid) => {
      cachedClientId = cid;
      cachedClientIdExp = Date.now() + CLIENT_ID_TTL_MS;
      return cid;
    })
    .finally(() => {
      if (inflightClientId === job) inflightClientId = null;
    });

  inflightClientId = job;
  return job;
}

async function withClientIDRetry(fn, signal) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let cid;
    try {
      cid = await getClientID(attempt > 0, signal);
    } catch (error) {
      lastError = error;
      continue;
    }
    try {
      return await fn(cid);
    } catch (error) {
      lastError = error;
      if (!(error instanceof InvalidClientIdError)) throw error;
    }
  }
  throw lastError || new Error("permintaan SoundCloud gagal");
}

export function upgradeArtwork(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  return trimmed.replace("-large", "-t500x500");
}

function scoreTranscoding(item) {
  if (!item?.url) return -1;
  const protocol = String(item?.format?.protocol || "").toLowerCase();
  const mime = String(item?.format?.mime_type || "").toLowerCase();
  const preset = String(item?.preset || "").toLowerCase();

  // Lewati stream terenkripsi atau manifest ABR multi-variant.
  if (protocol.includes("encrypted") || mime.includes("mpegurl")) return -1;
  if (protocol !== "progressive" && protocol !== "hls") return -1;

  // Prioritas murni JS (tanpa ffmpeg):
  // 1. Progressive MP3/M4A (satu file utuh)
  // 2. HLS MP3 (concat MP3 langsung)
  // 3. HLS MP4/AAC 160k -> 96k (concat fMP4 .m4a langsung, kualitas asli 160kbps)
  let score = 0;
  if (!item.snipped) score += 100;

  if (protocol === "progressive") {
    score += mime.startsWith("audio/mpeg") ? 90 : 80;
  } else if (protocol === "hls") {
    if (mime.startsWith("audio/mpeg")) score += 75;
    else if (mime.startsWith("audio/mp4")) {
      score += preset.includes("160") ? 70 : preset.includes("96") ? 60 : 65;
    } else {
      score += 30;
    }
  }
  return score;
}

export function pickTranscoding(transcodings) {
  if (!Array.isArray(transcodings)) return null;
  let best = null;
  let bestScore = -1;
  for (const item of transcodings) {
    const score = scoreTranscoding(item);
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}

export function formatMeta(transcoding) {
  const mime = String(transcoding?.format?.mime_type || "").toLowerCase();
  const preset = String(transcoding?.preset || "").toLowerCase();

  if (mime.startsWith("audio/mpeg")) {
    return {
      ext: "mp3",
      mimeType: "audio/mpeg",
      quality: "128kbps",
      bytesPerSec: 16_000,
    };
  }
  if (mime.startsWith("audio/mp4")) {
    const kbps = preset.includes("160") ? 160 : preset.includes("96") ? 96 : 128;
    return {
      ext: "m4a",
      mimeType: "audio/mp4",
      quality: `${kbps}kbps`,
      bytesPerSec: Math.round((kbps * 1000) / 8),
    };
  }
  return {
    ext: "m4a",
    mimeType: "audio/mp4",
    quality: "original",
    bytesPerSec: 16_000,
  };
}

async function resolveWithClientID(cid, trackUrl, signal) {
  const endpoint = `${RESOLVE_URL}?url=${encodeURIComponent(trackUrl)}&client_id=${encodeURIComponent(cid)}`;
  const { body, status } = await getBody(endpoint, HOME_URL, signal);

  if (status === 401 || status === 403) throw new InvalidClientIdError();
  if (status === 404 || status === 410) {
    throw new Error(`track SoundCloud tidak tersedia: HTTP ${status}`);
  }
  if (status !== 200) {
    throw new Error(`API SoundCloud membalas HTTP ${status}`);
  }

  let payload;
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch (error) {
    throw new Error(`gagal membaca respons SoundCloud: ${error.message}`);
  }

  if (!payload || typeof payload !== "object") {
    throw new Error("respons SoundCloud tidak valid");
  }
  return payload;
}

export async function fetchTrackByUrl(trackUrl, signal) {
  return withClientIDRetry((cid) => resolveWithClientID(cid, trackUrl, signal), signal);
}

async function fetchTrackDetailById(cid, trackId, signal) {
  const endpoint = `${TRACK_URL}${encodeURIComponent(String(trackId))}?client_id=${encodeURIComponent(cid)}`;
  const { body, status } = await getBody(endpoint, HOME_URL, signal);
  if (status === 401 || status === 403) throw new InvalidClientIdError();
  if (status === 404 || status === 410) {
    throw new Error(`track SoundCloud tidak tersedia: HTTP ${status}`);
  }
  if (status !== 200) {
    throw new Error(`detail track SoundCloud membalas HTTP ${status}`);
  }
  try {
    return JSON.parse(body.toString("utf8"));
  } catch (error) {
    throw new Error(`gagal membaca detail track SoundCloud: ${error.message}`);
  }
}

async function resolveTranscodingUrl(transcodingUrl, cid, trackAuth, signal) {
  const sep = transcodingUrl.includes("?") ? "&" : "?";
  let target = `${transcodingUrl}${sep}client_id=${encodeURIComponent(cid)}`;
  if (String(trackAuth || "").trim()) {
    target += `&track_authorization=${encodeURIComponent(String(trackAuth).trim())}`;
  }

  const { body, status } = await getBody(target, HOME_URL, signal);
  if (status === 401 || status === 403) throw new InvalidClientIdError();
  if (status !== 200) {
    throw new Error(`transcoding SoundCloud membalas HTTP ${status}`);
  }

  let payload;
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch (error) {
    throw new Error(`gagal membaca URL media SoundCloud: ${error.message}`);
  }
  const mediaUrl = String(payload?.url || "").trim();
  if (!mediaUrl) throw new Error("URL media SoundCloud kosong");
  return mediaUrl;
}

async function downloadMediaBuffer(mediaUrl, maxBytes, signal) {
  const { signal: combined, cleanup } = combineSignals(signal, 60_000);
  try {
    const response = await fetch(mediaUrl, {
      headers: {
        "User-Agent": BROWSER_UA,
        Referer: HOME_URL,
      },
      signal: combined,
    });
    if (response.status !== 200 && response.status !== 206) {
      throw new Error(`unduhan audio SoundCloud gagal: HTTP ${response.status}`);
    }
    const contentLength = Number(response.headers.get("content-length")) || 0;
    if (contentLength > maxBytes) {
      try {
        await response.body?.cancel();
      } catch {
        /* abaikan */
      }
      throw new Error(`ukuran audio melebihi batas ${Math.round(maxBytes / (1024 * 1024))} MB`);
    }
    return await readLimitedBuffer(response, maxBytes);
  } finally {
    cleanup();
  }
}

async function downloadHLS(playlistUrl, maxBytes, signal) {
  const { body, status } = await getBody(playlistUrl, HOME_URL, signal);
  if (status !== 200) {
    throw new Error(`playlist audio SoundCloud membalas HTTP ${status}`);
  }

  const resolveRef = (ref) => {
    try {
      return new URL(ref, playlistUrl).toString();
    } catch {
      return ref;
    }
  };

  let initUrl = "";
  const segments = [];
  for (const rawLine of body.toString("utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#EXT-X-MAP:")) {
      const m = EXT_MAP_PATTERN.exec(line);
      if (m) initUrl = resolveRef(m[1]);
      continue;
    }
    if (line.startsWith("#")) continue;
    segments.push(resolveRef(line));
  }

  if (!segments.length) {
    throw new Error("playlist audio SoundCloud tidak memuat segmen");
  }

  const capped = segments.slice(0, MAX_HLS_SEGMENTS);
  const urls = initUrl ? [initUrl, ...capped] : capped;

  const parts = new Array(urls.length);
  let cursor = 0;
  let totalBytes = 0;
  let firstError = null;
  const workerCount = Math.min(6, urls.length);

  async function worker() {
    while (!firstError && !signal?.aborted) {
      const idx = cursor++;
      if (idx >= urls.length) return;
      try {
        const part = await downloadMediaBuffer(urls[idx], maxBytes, signal);
        totalBytes += part.length;
        if (totalBytes > maxBytes) {
          firstError = new Error(
            `ukuran audio melebihi batas ${Math.round(maxBytes / (1024 * 1024))} MB`
          );
          return;
        }
        parts[idx] = part;
      } catch (error) {
        if (!firstError) firstError = error;
        return;
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (firstError) throw firstError;
  if (signal?.aborted) throw new Error("timeout");

  return Buffer.concat(parts, totalBytes);
}

export async function downloadAudio(source, maxBytes = DEFAULT_MAX_AUDIO_BYTES, signal) {
  const limit = Number(maxBytes) > 0 ? Number(maxBytes) : DEFAULT_MAX_AUDIO_BYTES;
  const cacheKey = source?.trackId ? String(source.trackId) : source?.transcoding?.url || "";

  const cached = getCachedAudio(cacheKey, limit);
  if (cached) return cached;

  if (cacheKey && inflightAudio.has(cacheKey)) {
    const shared = await inflightAudio.get(cacheKey);
    if (shared.buffer.length > limit) {
      throw new Error(`ukuran audio melebihi batas ${Math.round(limit / (1024 * 1024))} MB`);
    }
    return shared;
  }

  // Murni JS tanpa ffmpeg: unduh progressive atau gabung segmen HLS secara langsung.
  const job = withClientIDRetry(async (cid) => {
    let transcoding = source.transcoding;
    let trackAuth = source.trackAuth || "";

    if (!transcoding?.url && source.trackId) {
      const detail = await fetchTrackDetailById(cid, source.trackId, signal);
      transcoding = pickTranscoding(detail?.media?.transcodings);
      trackAuth = detail?.track_authorization || "";
    }

    if (!transcoding?.url) {
      throw new Error("track ini tidak menyediakan audio yang bisa diunduh");
    }

    const protocol = String(transcoding?.format?.protocol || "").toLowerCase();
    const meta = formatMeta(transcoding);
    const resolvedUrl = await resolveTranscodingUrl(transcoding.url, cid, trackAuth, signal);

    const buffer =
      protocol === "progressive"
        ? await downloadMediaBuffer(resolvedUrl, limit, signal)
        : await downloadHLS(resolvedUrl, limit, signal);

    const out = {
      buffer,
      mimeType: meta.mimeType,
      ext: meta.ext,
    };

    setCachedAudio(cacheKey, out);
    return out;
  }, signal);

  if (cacheKey) {
    inflightAudio.set(cacheKey, job);
    job.finally(() => {
      if (inflightAudio.get(cacheKey) === job) inflightAudio.delete(cacheKey);
    });
  }

  return job;
}

export async function searchTracks(query, limit = 5, signal) {
  const q = String(query || "").trim();
  if (!q) throw new Error("judul lagu tidak boleh kosong");
  const capped = Math.min(Math.max(Number(limit) || 5, 1), 15);

  return withClientIDRetry(async (cid) => {
    const params = new URLSearchParams({
      q,
      client_id: cid,
      limit: String(capped),
      offset: "0",
      app_locale: "en",
    });
    const { body, status } = await getBody(`${SEARCH_URL}?${params.toString()}`, HOME_URL, signal);
    if (status === 401 || status === 403) throw new InvalidClientIdError();
    if (status !== 200) throw new Error(`API SoundCloud membalas HTTP ${status}`);
    const payload = JSON.parse(body.toString("utf8"));
    return {
      query: q,
      total: Number(payload?.total_results) || 0,
      tracks: Array.isArray(payload?.collection) ? payload.collection : [],
    };
  }, signal);
}
