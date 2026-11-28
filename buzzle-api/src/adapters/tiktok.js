import * as scraper from "../scrapers/tiktok.js";
import { AppError } from "../errors.js";
import { extOf, qualityOfHeight } from "./common.js";
import { normalizeHashtags } from "../metadata.js";

export const platform = "tiktok";
const REFERER = "https://www.tiktok.com/";

export async function resolve(url) {
  const md = await scraper.fetch(url);
  const items = [];
  let imageIndex = 0;
  let videoIndex = 0;

  for (const photo of md.photos || []) {
    imageIndex += 1;
    items.push({
      type: "image",
      label: `Gambar ${imageIndex}`,
      quality: "original",
      width: null,
      height: null,
      ext: extOf(photo, "jpg"),
      size: 0,
      source: { kind: "url", url: photo, referer: REFERER },
    });
  }

  if (md.video_url) {
    videoIndex += 1;
    const source = { kind: "url", url: md.video_url, referer: REFERER };
    if (md.cookie) source.headers = { Cookie: md.cookie };
    items.push({
      type: "video",
      label: videoIndex > 1 ? `Video ${videoIndex}` : "Video",
      quality:
        qualityOfHeight(md.height, md.width) !== "original"
          ? qualityOfHeight(md.height, md.width)
          : md.resolution || "original",
      width: md.width || null,
      height: md.height || null,
      ext: "mp4",
      size: Number(md.size) || 0,
      source,
    });
  }

  // Sertakan trek audio terpisah jika tersedia (untuk post video maupun foto).
  if (md.audio_url) {
    const source = { kind: "url", url: md.audio_url, referer: REFERER };
    if (md.cookie) source.headers = { Cookie: md.cookie };
    items.push({
      type: "audio",
      label: "Audio",
      quality: "original",
      width: null,
      height: null,
      ext: extOf(md.audio_url, "mp3"),
      size: 0,
      source,
    });
  }

  if (!items.length) throw new AppError("PRIVATE");

  return {
    title: md.title || "",
    description: md.description || "",
    hashtags: normalizeHashtags(md.hashtags, md.description || md.title),
    author: {
      name: md.nickname || "",
      username: md.author || "",
      avatar: md.avatar || "",
    },
    thumbnail: md.thumbnail || "",
    duration: Math.round(Number(md.duration) || 0),
    publishedAt: md.created_at || md.upload_date || "",
    stats: {
      views: md.views,
      likes: md.likes,
      comments: md.comments,
      shares: md.shares,
    },
    music: md.music ? { title: md.music.title || "", author: md.music.author || "" } : null,
    items,
  };
}
