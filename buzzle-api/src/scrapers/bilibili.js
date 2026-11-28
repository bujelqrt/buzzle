import fs from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const QUALITY_MAP = {
  5: "144P",
  6: "240P",
  16: "360P",
  32: "480P",
  64: "720P",
  80: "1080P",
  112: "1080P HD",
  116: "1080P 60FPS",
  120: "4K",
};

const QUALITY_HEIGHT = {
  "144P": 144,
  "240P": 240,
  "360P": 360,
  "480P": 480,
  "720P": 720,
  "1080P": 1080,
  "1080P HD": 1080,
  "1080P 60FPS": 1080,
  "4K": 2160,
};

export const QUALITY_ORDER = [
  "4K",
  "1080P 60FPS",
  "1080P HD",
  "1080P",
  "720P",
  "480P",
  "360P",
  "240P",
  "144P",
];

const SHORT_DOMAINS = [
  "bili.im",
  "b23.tv",
  "b23.wtf",
  "b23.tf",
  "b23.icu",
  "b23.app",
  "bili2233.cn",
  "bili2233.ch",
  "b23bb.tv",
  "bstation.app",
];

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
export const REFERER = "https://www.bilibili.tv/";
const PLAYURL_API = "https://api.bilibili.tv/intl/gateway/web/playurl";

const isHevc = (c = "") => /hev|hvc/i.test(c);

function decodeEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function extractMeta(html, prop) {
  const re1 = new RegExp(
    `<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`,
    "i"
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`,
    "i"
  );
  const m = re1.exec(html) || re2.exec(html);
  return m ? decodeEntities(m[1]).trim() : "";
}

export async function resolveShortUrl(input) {
  let raw = String(input || "").trim();
  if (!raw) return raw;
  if (!/^https?:\/\//i.test(raw)) raw = "https://" + raw;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return input;
  }
  const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
  if (!SHORT_DOMAINS.some((d) => host === d || host.endsWith("." + d))) {
    return raw;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  timer.unref?.();
  try {
    const res = await fetch(raw, {
      headers: { "User-Agent": UA, Accept: "text/html" },
      redirect: "manual",
      signal: controller.signal,
    });
    const loc = res.headers.get("location");
    try {
      await res.body?.cancel();
    } catch {
      /* abaikan */
    }
    if (loc) return new URL(loc, raw).href;

    const res2 = await fetch(raw, {
      headers: { "User-Agent": UA },
      redirect: "follow",
      signal: controller.signal,
    });
    try {
      await res2.body?.cancel();
    } catch {
      /* abaikan */
    }
    if (res2.url && res2.url !== raw) return res2.url;
  } catch {
    /* fallback ke input */
  } finally {
    clearTimeout(timer);
  }
  return raw;
}

export function parseBilibiliTvUrl(input) {
  if (!input) throw new Error("URL Bilibili tidak valid");
  let s = String(input).trim();
  if (/^\d+$/.test(s)) return { raw_id: s };
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  let url;
  try {
    url = new URL(s);
  } catch {
    throw new Error("URL Bilibili tidak valid");
  }
  const p = url.pathname;
  const play = p.match(/\/play\/(\d+)(?:\/(\d+))?/i);
  if (play) return { type: "ogv", season_id: play[1], ep_id: play[2] || null };
  const vid =
    p.match(/\/(?:id|en|vi|th|ms|zh)?\/video\/(\d+)/i) || p.match(/\/video\/(\d+)/i);
  if (vid) return { type: "ugc", aid: vid[1] };
  const any = p.match(/\/(\d{10,})/);
  if (any) return { raw_id: any[1] };
  throw new Error("Format tautan Bilibili tidak dikenali");
}

async function fetchPageMeta(pageUrl, cookie) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  timer.unref?.();
  try {
    const headers = {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "id-ID,id;q=0.9,en;q=0.8",
      Referer: REFERER,
    };
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(pageUrl, { headers, redirect: "follow", signal: controller.signal });
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const chunks = [];
    let total = 0;
    for await (const chunk of res.body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      chunks.push(buf);
      if (total >= 256 * 1024) {
        await res.body.cancel().catch(() => {});
        break;
      }
    }
    const html = Buffer.concat(chunks).toString("utf8");
    let title = extractMeta(html, "og:title");
    if (!title) {
      const tm = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      if (tm) title = decodeEntities(tm[1]).trim();
    }
    title = title.replace(/\s*[-|–]\s*(?:Bilibili|Bstation)\s*$/i, "").trim();

    let thumbnail = "";
    let publishedAt = "";
    const ldMatch = html.match(
      /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i
    );
    if (ldMatch) {
      try {
        const parsedLd = JSON.parse(ldMatch[1]);
        const list = Array.isArray(parsedLd) ? parsedLd : [parsedLd];
        const videoObj = list.find((item) => item?.["@type"] === "VideoObject");
        if (videoObj) {
          if (videoObj.thumbnailUrl) thumbnail = String(videoObj.thumbnailUrl).trim();
          if (videoObj.uploadDate) publishedAt = String(videoObj.uploadDate).trim();
        }
      } catch {
        /* abaikan */
      }
    }
    if (!thumbnail) {
      thumbnail = extractMeta(html, "og:image").split("?")[0];
    }
    const description = extractMeta(html, "og:description");
    return { title, thumbnail, description, publishedAt };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function callPlayurlApi(params, cookie) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) qs.set(k, String(v));
  }
  const headers = {
    "User-Agent": UA,
    Referer: REFERER,
    Origin: "https://www.bilibili.tv",
    Accept: "application/json, text/plain, */*",
  };
  if (cookie) headers.Cookie = cookie;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  timer.unref?.();
  try {
    const res = await fetch(`${PLAYURL_API}?${qs.toString()}`, {
      headers,
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`API Bilibili membalas HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function getStreams(input, { qn = 120, cookie = "", locale = "id_ID" } = {}) {
  const resolved = await resolveShortUrl(input);
  const parsed = parseBilibiliTvUrl(resolved);

  const params = { s_locale: locale, platform: "web", qn, type: 0, device: "wap", tf: 0 };
  if (parsed.type === "ogv") {
    if (!parsed.ep_id) {
      throw new Error("Tautan /play/ Bilibili butuh ID episode (gunakan /play/SEASON/EP)");
    }
    params.ep_id = parsed.ep_id;
  } else {
    params.aid = parsed.aid || parsed.raw_id;
  }

  const [playResp, pageMeta] = await Promise.all([
    (async () => {
      let data = await callPlayurlApi(params, cookie);
      if (data.code !== 0 && parsed.raw_id && params.aid) {
        const retryParams = { ...params, ep_id: parsed.raw_id };
        delete retryParams.aid;
        data = await callPlayurlApi(retryParams, cookie);
      }
      return data;
    })(),
    fetchPageMeta(resolved, cookie),
  ]);

  if (playResp.code !== 0) {
    const msg = playResp.message || String(playResp.code);
    if (playResp.code === 10004001) {
      throw new Error("Konten Bilibili dibatasi wilayah (tidak tersedia)");
    }
    if ([10004004, 10004005, 10023006].includes(playResp.code)) {
      throw new Error(`Konten Bilibili butuh akun/premium: ${msg}`);
    }
    throw new Error(`API Bilibili error: ${msg}`);
  }

  const playurl = playResp.data?.playurl;
  if (!playurl) throw new Error("Data video Bilibili tidak tersedia");

  const allVids = (playurl.video || []).map((v) => {
    const r = v.video_resource || v;
    const qText = QUALITY_MAP[r.quality] || String(r.quality);
    return {
      qualityText: qText,
      height: Number(r.height) || QUALITY_HEIGHT[qText] || null,
      width: Number(r.width) || null,
      codecs: String(r.codecs || ""),
      size: Number(r.size) || 0,
      url: r.url || null,
    };
  });

  // Pilih satu stream per kualitas; prioritaskan AVC (H.264) agar kompatibel di semua browser/HP.
  const vg = {};
  for (const v of allVids) {
    if (!v.url) continue;
    const k = v.qualityText;
    if (!vg[k] || (!isHevc(v.codecs) && isHevc(vg[k].codecs))) {
      vg[k] = v;
    }
  }

  const videos = QUALITY_ORDER.filter((q) => vg[q]).map((q) => ({
    quality: q,
    url: vg[q].url,
    size: vg[q].size,
    width: vg[q].width,
    height: vg[q].height,
    codec: isHevc(vg[q].codecs) ? "hevc" : "avc",
  }));

  let bestAudio = null;
  for (const a of playurl.audio_resource || playurl.audio || []) {
    const r = a.audio_resource || a;
    if (!r.url) continue;
    if (!bestAudio || (Number(r.bandwidth) || 0) > bestAudio.bandwidth) {
      bestAudio = {
        url: r.url,
        size: Number(r.size) || 0,
        bandwidth: Number(r.bandwidth) || 0,
        codecs: String(r.codecs || "mp4a"),
      };
    }
  }

  const title =
    playurl.title || playurl.ep_title || playResp.data?.title || pageMeta?.title || "";

  return {
    resolvedUrl: resolved,
    id: parsed.ep_id || parsed.aid || parsed.raw_id || "",
    title,
    description: pageMeta?.description || "",
    thumbnail: pageMeta?.thumbnail || "",
    publishedAt: pageMeta?.publishedAt || "",
    durationSec: Math.round((Number(playurl.duration) || 0) / 1000),
    videos,
    audio: bestAudio,
    headers: { Referer: REFERER, Origin: "https://www.bilibili.tv" },
  };
}

async function downloadToFile(url, destPath, maxBytes, signal) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": UA,
      Referer: REFERER,
      Origin: "https://www.bilibili.tv",
    },
    signal,
  });
  if (!response.ok || !response.body) {
    try {
      await response.body?.cancel();
    } catch {
      /* abaikan */
    }
    throw new Error(`Unduhan stream Bilibili gagal: HTTP ${response.status}`);
  }

  const contentLength = Number(response.headers.get("content-length")) || 0;
  if (contentLength > maxBytes) {
    try {
      await response.body.cancel();
    } catch {
      /* abaikan */
    }
    throw new Error(`ukuran file melebihi batas ${Math.round(maxBytes / (1024 * 1024))} MB`);
  }

  let total = 0;
  const out = createWriteStream(destPath);
  const src = Readable.fromWeb(response.body);
  src.on("data", (chunk) => {
    total += chunk.length;
    if (total > maxBytes) {
      src.destroy(
        new Error(`ukuran file melebihi batas ${Math.round(maxBytes / (1024 * 1024))} MB`)
      );
    }
  });

  await pipeline(src, out, { signal });
  return total;
}

function runFfmpegCopy(videoPath, audioPath, outPath, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        videoPath,
        "-i",
        audioPath,
        "-c",
        "copy",
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-movflags",
        "+faststart",
        outPath,
      ],
      { stdio: ["ignore", "ignore", "pipe"] }
    );

    let errText = "";
    child.stderr.on("data", (d) => {
      errText += d.toString();
    });

    const onAbort = () => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* abaikan */
      }
      reject(new Error("timeout"));
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    child.on("error", (err) => {
      if (signal) signal.removeEventListener("abort", onAbort);
      reject(err);
    });
    child.on("close", (code) => {
      if (signal) signal.removeEventListener("abort", onAbort);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg gagal: ${errText.slice(-300)}`));
    });
  });
}

export async function downloadAndMux(source, maxBytes, signal) {
  const limit = Number(maxBytes) > 0 ? Number(maxBytes) : 100 * 1024 * 1024;
  if (!source?.videoUrl || !source?.audioUrl) {
    throw new Error("Stream video/audio Bilibili tidak lengkap");
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "buzzle-bili-"));
  const vPath = path.join(tmpDir, "video.m4s");
  const aPath = path.join(tmpDir, "audio.m4s");
  const outPath = path.join(tmpDir, "out.mp4");
  const cleanup = () => fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});

  try {
    const [vBytes, aBytes] = await Promise.all([
      downloadToFile(source.videoUrl, vPath, limit, signal),
      downloadToFile(source.audioUrl, aPath, limit, signal),
    ]);
    if (vBytes + aBytes > limit) {
      throw new Error(`ukuran file melebihi batas ${Math.round(limit / (1024 * 1024))} MB`);
    }

    await runFfmpegCopy(vPath, aPath, outPath, signal);
    await Promise.all([
      fs.rm(vPath, { force: true }).catch(() => {}),
      fs.rm(aPath, { force: true }).catch(() => {}),
    ]);

    const stat = await fs.stat(outPath);
    if (stat.size > limit) {
      throw new Error(`ukuran file melebihi batas ${Math.round(limit / (1024 * 1024))} MB`);
    }

    const body = createReadStream(outPath);
    body.once("close", cleanup);
    return { body, contentLength: stat.size, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
