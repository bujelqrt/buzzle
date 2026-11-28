import * as scraper from "../scrapers/yt.js";
import { config } from "../config.js";
import { normalizeHashtags } from "../metadata.js";

export const platform = "youtube";

const MAX_YT_BYTES = 40 * 1024 * 1024;

export async function resolve(url) {
  // Resolve hanya mengambil metadata + URL format. Unduhan dan mux ffmpeg
  // dilakukan saat /api/download agar resolve tidak kena timeout.
  const cap = Math.min(config.maxDownloadBytes || MAX_YT_BYTES, MAX_YT_BYTES);
  const info = await scraper.fetchInfo(url, cap);
  const thumbnail = info.video_id
    ? `https://i.ytimg.com/vi/${info.video_id}/hqdefault.jpg`
    : "";

  return {
    title: info.title || "",
    description: info.description || "",
    hashtags: normalizeHashtags([], `${info.title || ""}\n${info.description || ""}`),
    author: { name: info.author || "", username: "", avatar: "" },
    thumbnail,
    duration: Math.round(Number(info.duration) || 0),
    publishedAt: info.published_at || "",
    stats: {
      views: info.views,
      likes: null,
      comments: null,
      shares: null,
    },
    music: null,
    items: [
      {
        type: "video",
        label: "Video",
        quality: "best",
        width: Number(info.formats?.videoWidth) || null,
        height: Number(info.formats?.videoHeight) || null,
        ext: "mp4",
        size: info.size,
        source: {
          kind: "youtube",
          formats: info.formats,
          maxBytes: cap,
        },
      },
    ],
  };
}
