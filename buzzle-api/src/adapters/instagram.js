import * as scraper from "../scrapers/ig.js";
import { AppError } from "../errors.js";
import { extOf, firstLine, qualityOfHeight } from "./common.js";
import { normalizeHashtags } from "../metadata.js";

export const platform = "instagram";
const REFERER = "https://www.instagram.com/";

export async function resolve(url) {
  const md = await scraper.fetch(url);
  const items = [];
  let imageIndex = 0;
  let videoIndex = 0;

  for (const item of md.items || []) {
    if (item.video) {
      videoIndex += 1;
      // Video dengan trek audio terpisah harus dimux ffmpeg; tanpa audio
      // URL bisa dialirkan langsung.
      items.push({
        type: "video",
        label: videoIndex > 1 ? `Video ${videoIndex}` : "Video",
        quality: qualityOfHeight(item.height),
        width: item.width || null,
        height: item.height || null,
        ext: "mp4",
        size: 0,
        source: item.audio_url
          ? { kind: "ffmpeg-ig", item, referer: REFERER }
          : { kind: "url", url: item.url, referer: REFERER },
      });
    } else {
      imageIndex += 1;
      items.push({
        type: "image",
        label: `Gambar ${imageIndex}`,
        quality: "original",
        width: item.width || null,
        height: item.height || null,
        ext: extOf(item.url, "jpg"),
        size: 0,
        source: { kind: "url", url: item.url, referer: REFERER },
      });
    }
  }

  if (!items.length) throw new AppError("PRIVATE");

  return {
    title: firstLine(
      md.caption,
      md.author ? `Instagram post by @${md.author}` : "Instagram post"
    ),
    description: md.caption || "",
    hashtags: normalizeHashtags([], md.caption),
    author: {
      name: md.full_name || "",
      username: md.author || "",
      avatar: md.avatar || "",
    },
    thumbnail: md.thumbnail || "",
    duration: md.duration || 0,
    publishedAt: md.upload_date || (md.taken_at || ""),
    stats: {
      views: md.views,
      likes: md.likes,
      comments: md.comments,
      shares: null,
    },
    music: null,
    items,
  };
}
