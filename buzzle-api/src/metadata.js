import { issueToken } from "./tokens.js";

export const REFERERS = {
  tiktok: "https://www.tiktok.com/",
  instagram: "https://www.instagram.com/",
  threads: "https://www.threads.com/",
  x: "https://x.com/",
  facebook: "https://www.facebook.com/",
  youtube: "https://www.youtube.com/",
  soundcloud: "https://soundcloud.com/",
  mediafire: "https://www.mediafire.com/",
  bilibili: "https://www.bilibili.tv/",
  douyin: "https://www.douyin.com/",
  rednote: "https://www.rednote.com/",
  snackvideo: "https://www.snackvideo.com/",
};

const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "igsh",
  "igshid",
  "si",
  "feature",
  "ref",
  "ref_src",
  "ref_url",
  "share",
  "share_from",
  "share_id",
  "share_source",
  "share_token",
  "is_from_webapp",
  "sender_device",
  "web_id",
  "mibextid",
  "rdid",
  "_r",
  "_t",
  "_d",
  "xhsshare",
  "xsec_source",
  "xsec_token",
  "app",
  "source",
]);

function cleanControl(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

export function sanitizeText(value, max) {
  let text = cleanControl(value).trim();
  if (max > 0) {
    const chars = Array.from(text);
    if (chars.length > max) text = chars.slice(0, max).join("").trim();
  }
  return text;
}

function addHashtag(out, seen, value) {
  let tag = sanitizeText(value, 60).replace(/^#+/, "").replace(/\s+/g, " ");
  if (!tag || seen.has(tag.toLowerCase())) return;
  seen.add(tag.toLowerCase());
  out.push(tag);
}

export function normalizeHashtags(tags, text) {
  const out = [];
  const seen = new Set();
  for (const tag of Array.isArray(tags) ? tags : []) addHashtag(out, seen, tag);
  const source = cleanControl(text);
  const re = /(?:^|[\s(])#([\p{L}\p{N}_]{1,50})/gu;
  for (const match of source.matchAll(re)) addHashtag(out, seen, match[1]);
  return out.slice(0, 30);
}

export function toIso(value) {
  if (value === null || value === undefined || value === "") return null;
  let date;
  if (typeof value === "number" || /^\d+(\.\d+)?$/.test(String(value).trim())) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    date = new Date(n > 1e12 ? n : n * 1000);
  } else {
    date = new Date(String(value).trim());
  }
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function intOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

export function dimensionOrNull(value) {
  const n = intOrNull(value);
  return n && n > 0 ? n : null;
}

export function durationOrNull(value) {
  const n = Math.round(Number(value) || 0);
  return n > 0 ? n : null;
}

export function postTypeOf(items) {
  const hasImage = items.some((item) => item.type === "image");
  const hasVideo = items.some((item) => item.type === "video");
  const hasAudio = items.some((item) => item.type === "audio");
  const hasFile = items.some((item) => item.type === "file");
  if (hasImage && hasVideo) return "mixed";
  if (hasImage) return "photo";
  if (!hasVideo && hasAudio) return "audio";
  if (!hasVideo && !hasImage && !hasAudio && hasFile) return "file";
  return "video";
}

export function proxyUrl(platform, rawUrl, ip = "") {
  const value = String(rawUrl || "").trim();
  if (!value) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const token = issueToken({
    kind: "thumb",
    platform,
    url: url.toString(),
    referer: REFERERS[platform],
    ip,
  });
  return `/api/thumb?token=${encodeURIComponent(token)}`;
}

export function normalizeSourceUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || ""));
  } catch {
    return "";
  }
  url.hash = "";
  url.hostname = url.hostname.toLowerCase();
  const host = url.hostname.replace(/^www\./, "");

  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0] || "";
    return id ? `https://www.youtube.com/watch?v=${id}` : url.toString();
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com" || host === "music.youtube.com") {
    const id = url.searchParams.get("v");
    if (id) return `https://www.youtube.com/watch?v=${id}`;
    return `https://www.youtube.com${url.pathname}`;
  }
  if (host === "twitter.com") url.hostname = "x.com";
  if (host === "m.soundcloud.com") url.hostname = "soundcloud.com";
  if (host === "threads.net") url.hostname = "www.threads.com";

  if (["tiktok.com", "instagram.com", "threads.com", "threads.net", "x.com", "douyin.com", "xiaohongshu.com", "rednote.com"].includes(host)) {
    url.search = "";
  } else if (host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.com" || host === "fb.watch") {
    const keep = new URLSearchParams();
    for (const key of ["v", "fbid", "id", "story_fbid"]) {
      const value = url.searchParams.get(key);
      if (value) keep.set(key, value);
    }
    url.search = keep.toString();
  } else {
    for (const key of [...url.searchParams.keys()]) {
      if (key.toLowerCase().startsWith("utm_") || TRACKING_PARAMS.has(key.toLowerCase())) {
        url.searchParams.delete(key);
      }
    }
  }
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
  return url.toString();
}

export function sourceId(platform, raw) {
  try {
    const url = new URL(raw);
    if (platform === "youtube") {
      const id = url.searchParams.get("v") || url.pathname.split("/").filter(Boolean).pop() || "";
      return sanitizeText(id, 40);
    }
    if (platform === "facebook") {
      const id =
        url.searchParams.get("v") ||
        url.searchParams.get("fbid") ||
        url.searchParams.get("story_fbid");
      if (id) return sanitizeText(id, 40);
    }
    if (platform === "mediafire") {
      const match = url.pathname.match(/\/(?:file|download|file_premium)\/([a-z0-9]+)/i);
      if (match) return sanitizeText(match[1], 40);
    }
    if (platform === "bilibili") {
      const play = url.pathname.match(/\/play\/(\d+)(?:\/(\d+))?/i);
      if (play) return sanitizeText(play[2] || play[1], 40);
      const vid = url.pathname.match(/\/video\/(\d+)/i);
      if (vid) return sanitizeText(vid[1], 40);
    }
    const last = url.pathname.split("/").filter(Boolean).pop() || "";
    const cleaned = sanitizeText(last.replace(/\.[a-z0-9]{2,5}$/i, ""), 40);
    return cleaned || sanitizeText(url.searchParams.get("v"), 40) || "post";
  } catch {
    return "post";
  }
}

function stripFilenameNoise(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\uFE0F\u200D]/gu, "")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s-]+|[.\s-]+$/g, "");
}

export function fileBase(title, platform, id) {
  let base = stripFilenameNoise(title);
  if (!base) base = `${platform}-${stripFilenameNoise(id) || "media"}`;
  return Array.from(base).slice(0, 80).join("").trim() || `${platform}-media`;
}

export function downloadFilename(title, platform, id, ext) {
  const suffix = sanitizeText(ext, 10).toLowerCase() || "bin";
  let base = fileBase(title, platform, id);
  // Batas 80 karakter berlaku untuk seluruh nama file, termasuk ekstensi.
  const maxBase = Math.max(1, 80 - suffix.length - 1);
  base = Array.from(base).slice(0, maxBase).join("").replace(/[.\s-]+$/, "") || `${platform}-media`;
  return `${base}.${suffix}`;
}

export function contentDisposition(filename, fallback, disposition = "attachment") {
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
  const safeFallback = String(fallback).replace(/["\\]/g, "") || "download.bin";
  return `${disposition}; filename="${safeFallback}"; filename*=UTF-8''${encoded}`;
}
