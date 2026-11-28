import * as scraper from "../scrapers/threads.js";
import { AppError } from "../errors.js";
import { extOf, firstLine, qualityOfHeight } from "./common.js";
import { normalizeHashtags } from "../metadata.js";

export const platform = "threads";

export async function resolve(url) {
  const data = await scraper.fetchPost(url);
  const items = [];
  let videoIndex = 0;
  let imageIndex = 0;

  for (const v of data.videos || []) {
    videoIndex += 1;
    items.push({
      type: "video",
      label: videoIndex > 1 ? `Video ${videoIndex}` : "Video",
      quality: qualityOfHeight(v.height),
      width: v.width || null,
      height: v.height || null,
      ext: extOf(v.url, "mp4"),
      size: 0,
      source: {
        kind: "url",
        url: v.url,
        referer: scraper.REFERER,
      },
    });
  }

  for (const img of data.images || []) {
    imageIndex += 1;
    items.push({
      type: "image",
      label: `Gambar ${imageIndex}`,
      quality: qualityOfHeight(img.height),
      width: img.width || null,
      height: img.height || null,
      ext: extOf(img.url, "jpg"),
      size: 0,
      source: {
        kind: "url",
        url: img.url,
        referer: scraper.REFERER,
      },
    });
  }

  if (!items.length) throw new AppError("PRIVATE");

  const caption = String(data.caption || "").trim();
  const title = firstLine(caption, data.username ? `Post @${data.username}` : "Threads");
  const thumbnail = data.thumbnail || data.images?.[0]?.url || "";

  return {
    title,
    description: caption,
    hashtags: normalizeHashtags([], caption),
    author: {
      name: data.fullName || data.username || "",
      username: data.username || "",
      avatar: data.avatar || "",
    },
    thumbnail,
    duration: data.duration ? Math.round(data.duration) : null,
    publishedAt: data.takenAt || "",
    stats: {
      views: null,
      likes: data.likes,
      comments: data.replies,
      shares: data.reposts,
    },
    music: null,
    items,
  };
}
