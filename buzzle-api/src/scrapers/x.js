import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const mobileUA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const browserUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const googlebotUA = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const httpFetch = globalThis.fetch;

function parseFirstJson(text, marker) {
  const i = text.indexOf(marker);
  if (i < 0) return null;
  let rest = text.slice(i + marker.length);
  const eq = rest.indexOf("=");
  if (eq >= 0) rest = rest.slice(eq + 1);
  rest = rest.replace(/new Set\((\[[^\]]*\])\)/g, "$1").replace(/\bundefined\b/g, "null");
  let depth = 0, start = -1, end = -1, inStr = false, esc = false;
  for (let k = 0; k < rest.length; k++) {
    const c = rest[k];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") { if (depth === 0) start = k; depth++; }
    else if (c === "}") { depth--; if (depth === 0 && start >= 0) { end = k; break; } }
  }
  if (start < 0 || end < 0) return null;
  try { return JSON.parse(rest.slice(start, end + 1)); } catch { return null; }
}



const statusRe = /\/status(?:es)?\/(\d+)/i;

function extractStatusId(raw) {
  const m = String(raw || "").match(statusRe);
  return m ? m[1] : "";
}

export async function fetch(raw, mediaType = "") {
  const id = extractStatusId(raw);
  if (!id) throw new Error("link X kosong");
  const res = await httpFetch(`https://api.fxtwitter.com/status/${id}`);
  if (!res.ok) throw new Error(`FxTwitter HTTP ${res.status}`);
  const json = await res.json();
  const tweet = json.tweet || json;
  if (!tweet) throw new Error("tidak ada data tweet");
  const author = tweet.author || {};
  const media = tweet.media || {};
  const photos = [];
  const videos = [];
  // images
  for (const p of (media.photos || [])) {
    if (p.url) photos.push(p.url);
  }
  for (const v of (media.videos || [])) {
    if (v.url) videos.push(v);
  }
  // all media
  const allMedia = [];
  for (const u of photos) allMedia.push({ url: u, video: false, mime: "image/jpeg" });
  for (const v of videos) {
    allMedia.push({
      url: v.url,
      video: true,
      mime: v.format || "video/mp4",
      thumbnail: v.thumbnail_url || "",
      width: Number(v.width) || 0,
      height: Number(v.height) || 0,
      duration: Number(v.duration) || 0,
    });
  }
  // fallback: media.all
  if (allMedia.length === 0 && Array.isArray(media.all)) {
    for (const m of media.all) {
      if (m.url) {
        allMedia.push({
          url: m.url,
          video: !!m.video,
          mime: m.type === "video" ? "video/mp4" : "image/jpeg",
          thumbnail: m.thumbnail_url || "",
          width: Number(m.width) || 0,
          height: Number(m.height) || 0,
          duration: Number(m.duration) || 0,
        });
      }
    }
  }
  const filtered = allMedia.filter((m) => {
    if (mediaType === "video") return m.video;
    if (mediaType === "image") return !m.video;
    return true;
  });
  return {
    id: tweet.id || id,
    url: tweet.url || `https://x.com/i/status/${id}`,
    text: tweet.text || "",
    author: {
      screen_name: author.screen_name || author.username || "",
      name: author.name || "",
      avatar: author.avatar_url || "",
    },
    likes: Number(tweet.likes) || 0,
    retweets: Number(tweet.retweets) || 0,
    views: Number.isFinite(Number(tweet.views)) ? Number(tweet.views) : null,
    replies: Number.isFinite(Number(tweet.replies)) ? Number(tweet.replies) : null,
    created_at: tweet.created_at || "",
    created_unix: Number(tweet.created_timestamp) || 0,
    media: filtered,
  };
}

export async function downloadBytes(mediaUrl, maxBytes = 0) {
  mediaUrl = String(mediaUrl || "").trim();
  if (!mediaUrl) throw new Error("URL media kosong");
  const res = await httpFetch(mediaUrl);
  if (!res.ok && res.status !== 206) throw new Error(`unduhan media gagal: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (maxBytes > 0 && buf.length > maxBytes) throw new Error("ukuran media melebihi batas");
  return buf;
}
