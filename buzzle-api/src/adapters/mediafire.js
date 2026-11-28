import * as scraper from "../scrapers/mediafire.js";
import { AppError } from "../errors.js";

export const platform = "mediafire";

const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "m4v"]);
const AUDIO_EXTS = new Set(["mp3", "m4a", "wav", "ogg", "flac", "aac"]);
const IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "webp", "gif", "heic"]);

function extractExt(fileName, downloadUrl) {
  const candidates = [fileName];
  if (downloadUrl) {
    try {
      candidates.push(decodeURIComponent(downloadUrl.split("?")[0].split("/").pop() || ""));
    } catch {
      /* abaikan */
    }
  }
  for (const name of candidates) {
    const m = String(name || "").match(/\.([a-z0-9]{1,8})$/i);
    if (m) return m[1].toLowerCase();
  }
  return "bin";
}

function stripExt(fileName, ext) {
  const raw = String(fileName || "").trim();
  if (!raw || !ext) return raw;
  const suffix = `.${ext}`;
  if (raw.toLowerCase().endsWith(suffix.toLowerCase()) && raw.length > suffix.length) {
    return raw.slice(0, -suffix.length);
  }
  return raw;
}

function itemTypeOf(ext) {
  if (VIDEO_EXTS.has(ext)) return "video";
  if (AUDIO_EXTS.has(ext)) return "audio";
  if (IMAGE_EXTS.has(ext)) return "image";
  return "file";
}

export async function resolve(url) {
  const info = await scraper.fetchFile(url);
  if (!info?.downloadUrl) throw new AppError("PRIVATE");

  const ext = extractExt(info.fileName, info.downloadUrl);
  const type = itemTypeOf(ext);
  const displayName = info.fileName || `mediafire-${info.fileId || "file"}.${ext}`;
  const title = stripExt(displayName, ext) || displayName;

  const source = {
    kind: "url",
    url: info.downloadUrl,
    referer: info.referer || "https://www.mediafire.com/",
  };
  if (info.cookie) {
    source.headers = { Cookie: info.cookie };
  }

  return {
    title,
    description: info.fileType ? `${displayName} · ${info.fileType}` : displayName,
    hashtags: [],
    author: {
      name: "MediaFire",
      username: info.fileId || "",
      avatar: "",
    },
    thumbnail: "",
    duration: null,
    publishedAt: info.uploadedAt || "",
    stats: {
      views: null,
      likes: null,
      comments: null,
      shares: null,
    },
    music: null,
    items: [
      {
        type,
        label: type === "file" ? "File" : type === "image" ? "Gambar" : type === "audio" ? "Audio" : "Video",
        quality: info.fileType || ext.toUpperCase(),
        width: null,
        height: null,
        ext,
        size: info.sizeBytes || null,
        source,
      },
    ],
  };
}
