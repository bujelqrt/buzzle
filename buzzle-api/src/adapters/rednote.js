import * as scraper from "../scrapers/rednote.js";
import { AppError } from "../errors.js";
import { extOf, qualityOfHeight } from "./common.js";
import { normalizeHashtags } from "../metadata.js";

export const platform = "rednote";
const REFERER = "https://www.rednote.com/";

export async function resolve(url) {
  const note = await scraper.fetch(url);
  const items = [];
  let imageIndex = 0;
  let videoIndex = 0;

  if (note.type === "video") {
    for (const video of (note.video || []).slice(0, 3)) {
      videoIndex += 1;
      items.push({
        type: "video",
        label: videoIndex > 1 ? `Video ${videoIndex}` : "Video",
        quality: qualityOfHeight(video.height),
        width: video.width || null,
        height: video.height || null,
        ext: "mp4",
        size: Number(video.size) || 0,
        source: { kind: "url", url: video.url, referer: REFERER },
      });
    }
  } else {
    for (const image of note.image || []) {
      imageIndex += 1;
      items.push({
        type: "image",
        label: `Gambar ${imageIndex}`,
        quality: "original",
        width: image.width || null,
        height: image.height || null,
        ext: extOf(image.url, "jpg"),
        size: 0,
        source: { kind: "url", url: image.url, referer: REFERER },
      });
    }
  }

  if (!items.length) throw new AppError("PRIVATE");

  // Durasi RedNote kadang dalam milidetik.
  const rawDuration = Number(note.duration) || 0;
  const duration =
    rawDuration > 1000 ? Math.round(rawDuration / 1000) : Math.round(rawDuration);
  const publishedAt = Number(note.create_time) > 0 ? note.create_time : "";

  return {
    title: note.title || "",
    description: note.caption || note.title || "",
    hashtags: normalizeHashtags(note.tags, note.caption || note.title),
    author: {
      name: note.user?.fullname || "",
      username: note.user?.username || "",
      avatar: note.user?.avatar || "",
    },
    thumbnail: note.cover || "",
    duration,
    publishedAt,
    stats: {
      views: null,
      likes: note.stats?.likes,
      comments: note.stats?.comments,
      shares: note.stats?.shares,
    },
    music: null,
    items,
  };
}
