import * as scraper from "../scrapers/bilibili.js";
import { AppError } from "../errors.js";
import { config } from "../config.js";
import { normalizeHashtags } from "../metadata.js";

export const platform = "bilibili";

export async function resolve(url) {
  const info = await scraper.getStreams(url, {
    cookie: config.bilibiliCookie || "",
  });

  const cap = config.maxDownloadBytes || 100 * 1024 * 1024;
  const audioSize = Number(info.audio?.size) || 0;
  const items = [];

  for (const v of info.videos || []) {
    const combinedSize = v.size > 0 ? v.size + audioSize : null;
    if (info.audio?.url) {
      items.push({
        type: "video",
        label: `Video ${v.quality}`,
        quality: v.quality,
        width: v.width || null,
        height: v.height || null,
        ext: "mp4",
        size: combinedSize,
        source: {
          kind: "bilibili",
          videoUrl: v.url,
          audioUrl: info.audio.url,
          maxBytes: cap,
        },
      });
    } else {
      items.push({
        type: "video",
        label: `Video ${v.quality}`,
        quality: v.quality,
        width: v.width || null,
        height: v.height || null,
        ext: "mp4",
        size: v.size || null,
        source: {
          kind: "url",
          url: v.url,
          referer: scraper.REFERER,
          headers: { Origin: "https://www.bilibili.tv" },
        },
      });
    }
  }

  if (info.audio?.url) {
    items.push({
      type: "audio",
      label: "Audio",
      quality: info.audio.bandwidth
        ? `${Math.round(info.audio.bandwidth / 1000)}kbps`
        : "original",
      width: null,
      height: null,
      ext: "m4a",
      size: info.audio.size || null,
      source: {
        kind: "url",
        url: info.audio.url,
        referer: scraper.REFERER,
        headers: { Origin: "https://www.bilibili.tv" },
      },
    });
  }

  if (!items.length) throw new AppError("PRIVATE");

  return {
    title: info.title || `Bilibili ${info.id || "Video"}`,
    description: info.description || "",
    hashtags: normalizeHashtags([], `${info.title || ""}\n${info.description || ""}`),
    author: {
      name: "Bilibili",
      username: "",
      avatar: "",
    },
    thumbnail: info.thumbnail || "",
    duration: info.durationSec || null,
    publishedAt: info.publishedAt || "",
    stats: {
      views: null,
      likes: null,
      comments: null,
      shares: null,
    },
    music: null,
    items,
  };
}
