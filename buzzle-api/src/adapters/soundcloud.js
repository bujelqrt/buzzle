import * as scraper from "../scrapers/soundcloud.js";
import { AppError } from "../errors.js";
import { config } from "../config.js";
import { normalizeHashtags } from "../metadata.js";

export const platform = "soundcloud";

const MAX_SC_BYTES = 64 * 1024 * 1024;

function parseTagList(rawTagList, genre) {
  const tags = [];
  if (genre) tags.push(String(genre).trim());
  const raw = String(rawTagList || "").trim();
  if (!raw) return tags;

  // Format tag_list SoundCloud memisahkan tag dengan spasi, atau tanda kutip untuk multi-kata.
  const re = /"([^"]+)"|(\S+)/g;
  for (const match of raw.matchAll(re)) {
    const tag = (match[1] || match[2] || "").trim();
    if (tag) tags.push(tag);
  }
  return tags;
}

export async function resolve(url) {
  const track = await scraper.fetchTrackByUrl(url);

  if (track.kind !== "track") {
    throw new AppError("PRIVATE");
  }

  const transcoding = scraper.pickTranscoding(track?.media?.transcodings);
  if (!transcoding) {
    throw new AppError("PRIVATE");
  }

  const cap = Math.min(config.maxDownloadBytes || MAX_SC_BYTES, MAX_SC_BYTES);
  const meta = scraper.formatMeta(transcoding);
  const durationSec = Math.round((Number(track.duration) || 0) / 1000);
  const estimatedSize = durationSec > 0 ? durationSec * meta.bytesPerSec : null;

  const artwork = scraper.upgradeArtwork(track.artwork_url || track.user?.avatar_url || "");
  const avatar = scraper.upgradeArtwork(track.user?.avatar_url || "");
  const authorName = String(track.user?.username || track.user?.full_name || "").trim();
  const authorHandle = String(track.user?.permalink || "").trim();

  const title = String(track.title || "").trim();
  const description = String(track.description || "").trim();
  const rawTags = parseTagList(track.tag_list, track.genre);

  return {
    title,
    description,
    hashtags: normalizeHashtags(rawTags, `${title}\n${description}`),
    author: {
      name: authorName,
      username: authorHandle,
      avatar,
    },
    thumbnail: artwork,
    duration: durationSec,
    publishedAt: track.created_at || track.display_date || "",
    stats: {
      views: track.playback_count,
      likes: track.likes_count,
      comments: track.comment_count,
      shares: track.reposts_count,
    },
    music: title || authorName ? { title, author: authorName } : null,
    items: [
      {
        type: "audio",
        label: "Audio",
        quality: meta.quality,
        width: null,
        height: null,
        ext: meta.ext,
        size: estimatedSize,
        source: {
          kind: "soundcloud",
          trackId: track.id,
          transcoding,
          trackAuth: track.track_authorization || "",
          maxBytes: cap,
        },
      },
    ],
  };
}
