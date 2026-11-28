import vm from "node:vm";

const BASE = "https://www.snackvideo.com";
const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_SCRIPT_BYTES = 4 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const httpFetch = globalThis.fetch;

function urlOf(list, key = "url") {
  if (!Array.isArray(list)) return null;
  for (const item of list) {
    if (item && typeof item === "object" && item[key]) return String(item[key]);
  }
  return null;
}

function toIso(ts) {
  if (!ts || !Number.isFinite(Number(ts))) return null;
  return new Date(Number(ts)).toISOString();
}

function hashtagsFrom(caption) {
  if (!caption) return [];
  const out = new Set();
  for (const m of String(caption).matchAll(/#+([\p{L}\p{N}_]+)/gu)) {
    out.add(m[1]);
  }
  return [...out];
}

function extractNuxtScript(html) {
  const re = /<script[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const src = m[1];
    const marker = src.indexOf("window.__NUXT__");
    if (marker === -1) continue;
    const expr = src.slice(marker + "window.__NUXT__".length).replace(/^\s*=\s*/, "").trim();
    if (expr.length > MAX_SCRIPT_BYTES) {
      throw new Error("Payload __NUXT__ SnackVideo terlalu besar");
    }
    return expr;
  }
  return null;
}

function evalNuxt(expr) {
  // Sandbox terisolasi tanpa akses host timer/process/require/codegen.
  const sandbox = {
    window: {},
    document: { cookie: "", location: { href: `${BASE}/` } },
    navigator: { userAgent: DEFAULT_UA, language: "id-ID" },
    location: { href: `${BASE}/` },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  const context = vm.createContext(sandbox, {
    codeGeneration: { strings: false, wasm: false },
  });
  try {
    vm.runInContext(`window.__NUXT__ = ${expr};`, context, {
      timeout: 2000,
      filename: "snackvideo-nuxt.js",
    });
  } catch (err) {
    throw new Error(`gagal membaca data halaman SnackVideo: ${err.message}`);
  }
  const nuxt = sandbox.window.__NUXT__;
  if (!nuxt || typeof nuxt !== "object") {
    throw new Error("data halaman SnackVideo tidak ditemukan");
  }
  return nuxt;
}

function readPageData(html) {
  const expr = extractNuxtScript(html);
  if (!expr) throw new Error("halaman SnackVideo tidak berisi data SSR");
  const nuxt = evalNuxt(expr);
  const data = Array.isArray(nuxt.data) ? nuxt.data[0] : nuxt.data;
  return { nuxt, data: data || {} };
}

function qualitiesFrom(raw) {
  const sets = raw?.transcode_manifest_info?.adaptationSet;
  if (!Array.isArray(sets)) return [];
  const out = [];
  for (const set of sets) {
    const reps = Array.isArray(set?.representation) ? set.representation : [];
    for (const rep of reps) {
      if (!rep?.url || rep.hidden) continue;
      out.push({
        label:
          (typeof rep.qualityLabel === "string" && rep.qualityLabel) ||
          (rep.width && rep.height ? `${rep.width}x${rep.height}` : ""),
        width: Number(rep.width) || null,
        height: Number(rep.height) || null,
        bitrateKbps: Number(rep.avgBitrate ?? rep.maxBitrate) || 0,
        fileSize: Number(rep.fileSize) || 0,
        url: String(rep.url),
      });
    }
  }
  out.sort(
    (a, b) =>
      (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0) ||
      b.bitrateKbps - a.bitrateKbps ||
      b.fileSize - a.fileSize
  );
  return out;
}

function normalizePhoto(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = raw.photo_id_str
    ? String(raw.photo_id_str)
    : raw.photo_id
      ? String(raw.photo_id)
      : null;
  if (!id) return null;

  const username = raw.kwai_id ? String(raw.kwai_id) : "";
  const durationMs = Number(raw?.ext_params?.video) || 0;

  return {
    id,
    url: username ? `${BASE}/@${username}/video/${id}` : `${BASE}/video/${id}`,
    caption: String(raw.caption || ""),
    hashtags: hashtagsFrom(raw.caption),
    createdAt: toIso(raw.timestamp),
    duration: durationMs > 0 ? Math.round(durationMs / 1000) : 0,
    playUrl: urlOf(raw.main_mv_urls) || "",
    playUrlFallback:
      Array.isArray(raw.main_mv_urls) && raw.main_mv_urls[1]?.url
        ? String(raw.main_mv_urls[1].url)
        : "",
    coverUrl: urlOf(raw.cover_thumbnail_urls) || urlOf(raw.cover_first_frame_urls) || "",
    qualities: qualitiesFrom(raw),
    author: {
      username,
      name: String(raw.user_name || ""),
      avatar: urlOf(raw.headurls) || "",
    },
    stats: {
      views: raw.view_count ?? null,
      likes: raw.like_count ?? null,
      comments: raw.comment_count ?? null,
      shares: raw.forward_count ?? null,
    },
    music: raw.music
      ? {
          title: String(raw.music.name || ""),
          author: String(raw.music.artist || ""),
          url: String(raw.music.url || urlOf(raw.music.audioUrls) || ""),
        }
      : null,
  };
}

function videoIdFromUrl(href) {
  try {
    const p = new URL(href).pathname;
    const m = p.match(/\/(?:video|photo)\/(\d{8,})/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

export async function fetch(raw) {
  const input = String(raw || "").trim();
  if (!input) throw new Error("link SnackVideo tidak valid");
  const target = /^\d{8,}$/.test(input)
    ? `${BASE}/video/${input}`
    : /^https?:\/\//i.test(input)
      ? input
      : `https://${input}`;

  const res = await httpFetch(target, {
    redirect: "follow",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      "User-Agent": DEFAULT_UA,
      Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
      "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
      Referer: `${BASE}/`,
    },
  });

  if (res.status === 404 || res.status === 410) {
    throw new Error("video SnackVideo tidak tersedia");
  }
  if (!res.ok) throw new Error(`SnackVideo membalas HTTP ${res.status}`);

  const html = await res.text();
  const finalUrl = res.url || target;
  const { data } = readPageData(html);
  const list = Array.isArray(data.photoList) ? data.photoList : [];
  if (!list.length) throw new Error("video SnackVideo tidak ditemukan di halaman ini");

  const videos = list.map(normalizePhoto).filter(Boolean);
  const wanted = videoIdFromUrl(finalUrl) || videoIdFromUrl(target);
  const video = wanted ? videos.find((v) => v.id === wanted) : videos[0];
  if (!video) throw new Error("video SnackVideo tidak tersedia atau privat");
  if (!video.playUrl && video.qualities.length === 0) {
    throw new Error("video SnackVideo tidak memuat URL media");
  }
  return video;
}
