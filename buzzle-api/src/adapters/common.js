const EXT_WHITELIST = new Set([
  "mp4",
  "m4a",
  "mp3",
  "webm",
  "mov",
  "jpg",
  "jpeg",
  "png",
  "webp",
  "heic",
  "gif",
]);

export function extOf(url, fallback) {
  try {
    const match = new URL(url).pathname.match(/\.([a-z0-9]{2,5})$/i);
    if (match) {
      const ext = match[1].toLowerCase();
      if (EXT_WHITELIST.has(ext)) return ext;
    }
  } catch {
    /* URL tidak valid, pakai fallback */
  }
  return fallback;
}

export function qualityOfHeight(height, width = 0) {
  const h = Number(height) || 0;
  const w = Number(width) || 0;
  const shortSide = h > 0 && w > 0 ? Math.min(h, w) : h;
  if (shortSide >= 2160) return "2160p";
  if (shortSide >= 1440) return "1440p";
  if (shortSide >= 1080) return "1080p";
  if (shortSide >= 720) return "720p";
  if (shortSide >= 540) return "540p";
  if (shortSide >= 480) return "480p";
  if (shortSide >= 360) return "360p";
  return "original";
}

export function firstLine(text, fallback = "") {
  const line = String(text || "").split("\n")[0].trim();
  return line || fallback;
}
