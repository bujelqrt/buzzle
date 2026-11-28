import * as scraper from "../scrapers/snackvideo.js";
import { AppError } from "../errors.js";
import { extOf, firstLine, qualityOfHeight } from "./common.js";
import { normalizeHashtags } from "../metadata.js";

export const platform = "snackvideo";
const REFERER = "https://www.snackvideo.com/";

export async function resolve(url) {
  const video = await scraper.fetch(url);
  const items = [];
  const seenUrls = new Set();

  for (const q of video.qualities || []) {
    if (!q?.url || seenUrls.has(q.url)) continue;
    seenUrls.add(q.url);
    const baseQ = qualityOfHeight(q.height, q.width);
    items.push({
      type: "video",
      label: items.length === 0 ? "Video" : `Video ${items.length + 1}`,
      quality: baseQ !== "original" ? baseQ : q.label || "original",
      width: q.width || null,
      height: q.height || null,
      ext: extOf(q.url, "mp4"),
      size: Number(q.fileSize) || 0,
      source: { kind: "url", url: q.url, referer: REFERER },
    });
  }

  if (items.length === 0 && video.playUrl) {
    items.push({
      type: "video",
      label: "Video",
      quality: "original",
      width: null,
      height: null,
      ext: extOf(video.playUrl, "mp4"),
      size: 0,
      source: { kind: "url", url: video.playUrl, referer: REFERER },
    });
  }

  if (video.music?.url) {
    items.push({
      type: "audio",
      label: "Audio",
      quality: "original",
      width: null,
      height: null,
      ext: extOf(video.music.url, "mp3"),
      size: 0,
      source: { kind: "url", url: video.music.url, referer: REFERER },
    });
  }

  if (!items.length) throw new AppError("PRIVATE");

  const authorFallback = video.author?.username
    ? `Video by @${video.author.username}`
    : "SnackVideo";

  return {
    title: firstLine(video.caption, authorFallback),
    description: video.caption || "",
    hashtags: normalizeHashtags(video.hashtags, video.caption),
    author: {
      name: video.author?.name || "",
      username: video.author?.username || "",
      avatar: video.author?.avatar || "",
    },
    thumbnail: video.coverUrl || "",
    duration: video.duration || 0,
    publishedAt: video.createdAt || "",
    stats: {
      views: video.stats?.views ?? null,
      likes: video.stats?.likes ?? null,
      comments: video.stats?.comments ?? null,
      shares: video.stats?.shares ?? null,
    },
    music:
      video.music && (video.music.title || video.music.author)
        ? { title: video.music.title || "", author: video.music.author || "" }
        : null,
    items,
  };
}
