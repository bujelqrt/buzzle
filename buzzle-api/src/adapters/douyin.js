import * as scraper from "../scrapers/douyin.js";
import { AppError } from "../errors.js";
import { extOf, qualityOfHeight } from "./common.js";
import { normalizeHashtags } from "../metadata.js";

export const platform = "douyin";
const REFERER = "https://www.douyin.com/";

export async function resolve(url) {
  const note = await scraper.fetch(url);
  const items = [];
  let imageIndex = 0;
  let videoIndex = 0;

  const video = scraper.videoUrl(note);
  if (video) {
    videoIndex += 1;
    items.push({
      type: "video",
      label: videoIndex > 1 ? `Video ${videoIndex}` : "Video",
      quality: qualityOfHeight(note.media?.video?.height),
      width: note.media?.video?.width || null,
      height: note.media?.video?.height || null,
      ext: "mp4",
      size: 0,
      source: { kind: "url", url: video, referer: REFERER },
    });
  }

  for (const image of scraper.imageUrls(note)) {
    imageIndex += 1;
    const raw = (note.media?.images || [])[imageIndex - 1] || {};
    items.push({
      type: "image",
      label: `Gambar ${imageIndex}`,
      quality: "original",
      width: raw.width || null,
      height: raw.height || null,
      ext: extOf(image, "jpg"),
      size: 0,
      source: { kind: "url", url: image, referer: REFERER },
    });
  }

  const musicURL = note.music?.play_url || "";
  if (imageIndex > 0 && !video && musicURL) {
    items.push({
      type: "audio",
      label: "Audio",
      quality: "original",
      width: null,
      height: null,
      ext: extOf(musicURL, "mp3"),
      size: 0,
      source: { kind: "url", url: musicURL, referer: REFERER },
    });
  }

  if (!items.length) throw new AppError("PRIVATE");

  return {
    title: note.title || "",
    description: note.description || "",
    hashtags: normalizeHashtags(note.hashtags, `${note.title || ""}\n${note.description || ""}`),
    author: {
      name: note.author?.nickname || "",
      username: note.author?.unique_id || "",
      avatar: note.author?.avatar?.url || "",
    },
    thumbnail: note.media?.covers?.[0]?.url || (note.media?.images?.[0]?.url || ""),
    duration: Math.round((Number(note.duration_ms) || 0) / 1000),
    publishedAt: note.created_at || "",
    stats: {
      views: note.stats?.play_count,
      likes: note.stats?.digg_count,
      comments: note.stats?.comment_count,
      shares: note.stats?.share_count,
    },
    music: note.music
      ? { title: note.music.title || "", author: note.music.author || "" }
      : null,
    items,
  };
}
