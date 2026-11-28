import * as scraper from "../scrapers/fb.js";
import { AppError } from "../errors.js";
import { extOf } from "./common.js";
import { normalizeHashtags } from "../metadata.js";

export const platform = "facebook";
const REFERER = "https://www.facebook.com/";

// "2.8M views · 1.3K reactions | " dibuang; kalimat sesudahnya dipertahankan.
const VIEWS_REACTIONS_PREFIX =
  /^\s*[\d.,]+\s*[KMB]?\s*views?\s*[·•.\-–—|]+\s*[\d.,]+\s*[KMB]?\s*reactions?\s*[|·•]\s*/i;

function stripViewsPrefix(text) {
  const raw = String(text || "");
  return raw.replace(VIEWS_REACTIONS_PREFIX, "").trim();
}

export async function resolve(url) {
  const md = await scraper.fetch(url);
  const items = [];
  const isVideo = Boolean(md.video_hd || md.video_sd);
  let imageIndex = 0;
  let videoIndex = 0;

  if (md.video_hd) {
    videoIndex += 1;
    items.push({
      type: "video",
      label: "Video HD",
      quality: "HD",
      width: null,
      height: null,
      ext: "mp4",
      size: 0,
      source: { kind: "url", url: md.video_hd, referer: REFERER },
    });
  }
  if (md.video_sd) {
    videoIndex += 1;
    items.push({
      type: "video",
      label: "Video SD",
      quality: "SD",
      width: null,
      height: null,
      ext: "mp4",
      size: 0,
      source: { kind: "url", url: md.video_sd, referer: REFERER },
    });
  }
  for (const image of md.images || []) {
    // Poster video bukan foto terpisah.
    if (isVideo && image === md.poster) continue;
    imageIndex += 1;
    items.push({
      type: "image",
      label: `Gambar ${imageIndex}`,
      quality: "original",
      width: null,
      height: null,
      ext: extOf(image, "jpg"),
      size: 0,
      source: { kind: "url", url: image, referer: REFERER },
    });
  }

  if (!items.length) throw new AppError("PRIVATE");

  const title = stripViewsPrefix(md.title);
  const caption = stripViewsPrefix(md.caption);

  return {
    title,
    description: caption,
    hashtags: normalizeHashtags([], caption || title),
    author: {
      // Scraper tidak menyediakan nama pengunggah; md.fullname berasal dari judul video.
      name: null,
      username: md.username || "",
      avatar: "",
    },
    thumbnail: md.poster || "",
    duration: 0,
    publishedAt: md.published_at || "",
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
