import * as scraper from "../scrapers/x.js";
import { AppError } from "../errors.js";
import { config } from "../config.js";
import { extOf, firstLine, qualityOfHeight } from "./common.js";
import { normalizeHashtags } from "../metadata.js";

export const platform = "x";
const REFERER = "https://x.com/";

export async function resolve(url) {
  if (!config.allowThirdPartyFallback) {
    // Scraper X sepenuhnya bergantung pada api.fxtwitter.com.
    throw new AppError("UNSUPPORTED");
  }

  const post = await scraper.fetch(url);
  const items = [];
  let thumbnail = "";
  let duration = 0;
  let imageIndex = 0;
  let videoIndex = 0;

  for (const media of post.media || []) {
    if (media.video) {
      videoIndex += 1;
      if (!thumbnail && media.thumbnail) thumbnail = media.thumbnail;
      if (media.duration > duration) duration = media.duration;
      items.push({
        type: "video",
        label: videoIndex > 1 ? `Video ${videoIndex}` : "Video",
        quality: qualityOfHeight(media.height),
        width: media.width || null,
        height: media.height || null,
        ext: extOf(media.url, "mp4"),
        size: 0,
        source: { kind: "url", url: media.url, referer: REFERER },
      });
    } else {
      if (!thumbnail) thumbnail = media.url;
      imageIndex += 1;
      items.push({
        type: "image",
        label: `Gambar ${imageIndex}`,
        quality: "original",
        width: null,
        height: null,
        ext: extOf(media.url, "jpg"),
        size: 0,
        source: { kind: "url", url: media.url, referer: REFERER },
      });
    }
  }

  if (!items.length) throw new AppError("PRIVATE");

  return {
    title: firstLine(post.text, `Post by @${post.author?.screen_name || "unknown"}`),
    description: post.text || "",
    hashtags: normalizeHashtags([], post.text),
    author: {
      name: post.author?.name || "",
      username: post.author?.screen_name || "",
      avatar: post.author?.avatar || "",
    },
    thumbnail,
    duration,
    publishedAt: post.created_at || post.created_unix || "",
    stats: {
      views: post.views,
      likes: post.likes,
      comments: post.replies,
      shares: null,
    },
    music: null,
    items,
  };
}
