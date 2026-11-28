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
  const brace = rest.indexOf("{");
  if (eq >= 0 && (brace < 0 || eq < brace)) rest = rest.slice(eq + 1);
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




const shareBaseURL = "https://www.iesdouyin.com/share/video/";
const ttwidURL = "https://ttwid.bytedance.com/ttwid/union/register/";

const urlRe = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:douyin\.com|iesdouyin\.com)\/[^\s"'<>]*/i;
const idRe = /\/(?:video|note|share\/video)\/(\d{15,22})/i;
const bareIdRe = /^\d{15,22}$/;

let guestCookieCache = null;
let guestCookieExp = 0;

function extractUrl(raw) {
  raw = String(raw || "").trim();
  if (!raw) return "";
  const m = raw.match(urlRe);
  if (!m) return "";
  let match = m[0].replace(/[.,;:!?)]"']+$/, "");
  if (!match) return "";
  if (!/^https?:\/\//i.test(match)) match = "https://" + match;
  return match;
}

function extractId(raw) {
  raw = String(raw || "").trim();
  if (!raw) return "";
  const m = raw.match(idRe);
  if (m) return m[1];
  if (bareIdRe.test(raw)) return raw;
  return "";
}

async function guestCookie(force = false) {
  if (!force && guestCookieCache && Date.now() < guestCookieExp) return guestCookieCache;
  const payload = {"region":"cn","aid":1768,"needFid":false,"service":"www.ixigua.com","migrate_info":{"ticket":"","source":"node"},"cbUrlProtocol":"https","union":true};
  const res = await httpFetch(ttwidURL, {
    method: "POST",
    headers: { "User-Agent": mobileUA, "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify(payload),
  });
  let cookie = "";
  // node fetch headers getSetCookie
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  let expires = Date.now() + 24*3600*1000;
  for (const sc of setCookies) {
    const m = sc.match(/ttwid=([^;]+)/);
    if (m) {
      cookie = decodeURIComponent(m[1]);
      const maxAge = sc.match(/Max-Age=(\d+)/i);
      if (maxAge) expires = Date.now() + Number(maxAge[1])*1000;
      const exp = sc.match(/Expires=([^;]+)/i);
      if (exp && !maxAge) {
        const d = Date.parse(exp[1]);
        if (!isNaN(d)) expires = d;
      }
      break;
    }
  }
  if (!cookie) throw new Error(`cookie tamu Douyin tidak diterima: HTTP ${res.status}`);
  guestCookieCache = cookie;
  guestCookieExp = expires - 60000;
  return cookie;
}

async function postID(link) {
  const id = extractId(link);
  if (id) return id;
  const res = await httpFetch(link, { headers: { "User-Agent": mobileUA, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" }, redirect: "follow" });
  const finalUrl = res.url;
  if (finalUrl) {
    const fid = extractId(finalUrl);
    if (fid) return fid;
  }
  const body = await res.text();
  const fid = extractId(body);
  if (fid) return fid;
  throw new Error("link Douyin tidak valid");
}

async function sharePage(id) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const cookie = await guestCookie(attempt > 0);
      const res = await httpFetch(shareBaseURL + id + "/", {
        headers: {
          "User-Agent": mobileUA,
          "Accept": "text/html,application/xhtml+xml",
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
          "Referer": "https://www.douyin.com/",
          "Cookie": `ttwid=${cookie}`,
        },
      });
      const body = await res.text();
      if (res.ok && body.includes("_ROUTER_DATA")) return body;
      lastErr = new Error("post Douyin tidak tersedia");
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("post Douyin tidak tersedia");
}

function findItemList(value) {
  if (value && typeof value === "object") {
    if (Array.isArray(value.item_list) && value.item_list.length > 0) {
      const item = value.item_list[0];
      if (item && typeof item === "object" && "aweme_id" in item) return item;
    }
    for (const k of Object.keys(value)) {
      const r = findItemList(value[k]);
      if (r) return r;
    }
  } else if (Array.isArray(value)) {
    for (const v of value) {
      const r = findItemList(v);
      if (r) return r;
    }
  }
  return null;
}

function parseShareItem(page) {
  const marker = "_ROUTER_DATA = ";
  const idx = page.indexOf(marker);
  if (idx < 0) throw new Error("post Douyin tidak tersedia");
  const root = parseFirstJson(page, marker);
  const raw = findItemList(root);
  if (!raw) throw new Error("post Douyin tidak tersedia");
  return raw;
}

function shareAssetFirst(a) {
  if (!a) return "";
  const list = a.url_list || a.URLList || [];
  for (const l of list) if (l && String(l).trim()) return l;
  return "";
}
function shareAssetJpeg(a) {
  const list = (a && (a.url_list || a.URLList)) || [];
  for (const l of list) {
    const lower = String(l).toLowerCase();
    if (lower.includes(".jpeg") || lower.includes(".jpg")) return l;
  }
  return shareAssetFirst(a);
}

function noWatermark(link) {
  return String(link).replace("/playwm/", "/play/", 1);
}

function mediaFormat(link) {
  const lower = String(link).toLowerCase();
  if (lower.includes(".jpeg") || lower.includes(".jpg")) return "jpg";
  if (lower.includes(".webp")) return "webp";
  if (lower.includes(".png")) return "png";
  if (lower.includes(".heic")) return "heic";
  return "";
}

function firstNonEmpty(...vals) { for (const v of vals) if (v && String(v).trim()) return v; return ""; }

function noteFromItem(item, id) {
  const note = {
    kind: "video",
    title: String(item.desc || "").trim(),
    description: String(item.desc || "").trim(),
    content_id: id,
    platform: "douyin",
    web_url: `https://www.douyin.com/video/${id}`,
    hashtags: (item.text_extra || [])
      .map((extra) => extra?.hashtag_name)
      .filter((name) => name && String(name).trim()),
    duration_ms: item.video?.duration || 0,
    author: {},
    stats: {},
    media: { video: null, covers: [], images: [], streams: [], access: { referer: "https://www.douyin.com/" } },
  };
  if (item.create_time) note.created_at = new Date(item.create_time*1000).toISOString();
  const a = item.author || {};
  note.author = {
    uid: firstNonEmpty(a.uid, a.unique_id, a.short_id),
    sec_uid: a.sec_uid,
    unique_id: firstNonEmpty(a.unique_id, a.short_id),
    nickname: a.nickname,
    signature: a.signature,
    avatar: { url: shareAssetFirst(a.avatar_thumb), urls: a.avatar_thumb?.url_list || [] },
    stats: {
      follower_count: a.mplatform_followers_count || a.followers || 0,
      following_count: a.following_count || 0,
      content_count: a.aweme_count || 0,
      total_digg: a.total_favorited || 0,
    },
    web_url: a.sec_uid ? `https://www.douyin.com/user/${a.sec_uid}` : "",
  };
  const st = item.statistics || {};
  note.stats = {
    digg_count: st.digg_count || 0,
    play_count: st.play_count || 0,
    share_count: st.share_count || 0,
    collect_count: st.collect_count || 0,
    comment_count: st.comment_count || 0,
  };
  // images
  for (const image of item.images || []) {
    const asset = {
      url: shareAssetJpeg({ url_list: image.url_list }),
      urls: image.url_list || [],
      width: image.width || 0,
      height: image.height || 0,
    };
    if (!asset.url) continue;
    const f = mediaFormat(asset.url);
    if (f) asset.format = f;
    note.media.images.push(asset);
  }
  if (item.video?.cover) {
    note.media.covers.push({ url: shareAssetFirst(item.video.cover), urls: item.video.cover.url_list || [] });
  }
  if ((note.media.images || []).length > 0) {
    note.kind = "images";
    note.web_url = `https://www.douyin.com/note/${id}`;
  } else {
    // streams
    const streams = videoStreams(item);
    if (streams.length > 0) {
      note.media.video = { url: streams[0], urls: streams, width: item.video?.width || 0, height: item.video?.height || 0, format: "mp4" };
      for (const s of streams.slice(1)) note.media.streams.push({ url: s, urls: [s], format: "mp4" });
      const watermarked = shareAssetFirst(item.video?.play_addr);
      if (watermarked) note.media.streams.push({ url: watermarked, urls: [watermarked], format: "mp4", watermark: true });
    }
  }
  if (item.music) {
    note.music = {
      title: item.music.title,
      author: item.music.author,
      music_id: item.music.mid,
      play_url: shareAssetFirst(item.music.play_url),
      duration_ms: item.music.duration || 0,
      cover: { url: shareAssetFirst(item.music.cover_large), urls: item.music.cover_large?.url_list || [] },
    };
  }
  note.media.access = { referer: "https://www.douyin.com/" };
  return note;
}

function videoStreams(item) {
  const seen = new Set();
  const out = [];
  const push = (l) => { l = String(l || "").trim(); if (!l || seen.has(l)) return; seen.add(l); out.push(l); };
  const v = item.video || {};
  const videoID = String(v.play_addr?.uri || "").trim();
  if (videoID && !videoID.startsWith("http")) {
    for (const ratio of ["1080p", "720p"]) {
      push(`https://aweme.snssdk.com/aweme/v1/play/?video_id=${encodeURIComponent(videoID)}&ratio=${ratio}&line=0`);
    }
  }
  for (const br of v.bit_rate || []) {
    for (const l of br.play_addr?.url_list || []) push(noWatermark(l));
  }
  for (const l of v.play_addr?.url_list || []) push(noWatermark(l));
  return out;
}

export function videoUrl(note) {
  if (!note) return "";
  if (note.media?.video?.url) return note.media.video.url;
  for (const s of note.media?.streams || []) {
    if (s.watermark) continue;
    if (s.url) return s.url;
  }
  return "";
}
export function imageUrls(note) {
  return (note?.media?.images || []).map(i => i.url).filter(Boolean);
}
export function audioUrl(note) {
  return note?.music?.play_url || "";
}

export async function fetch(raw) {
  const link = extractUrl(raw);
  if (!link) throw new Error("link Douyin tidak valid");
  const id = await postID(link);
  const body = await sharePage(id);
  const item = parseShareItem(body);
  const note = noteFromItem(item, id);
  if (!note.content_id) throw new Error("post Douyin tidak tersedia");
  if (note.is_deleted || note.is_private) throw new Error("post Douyin tidak tersedia");
  if (!videoUrl(note) && (note.media?.images || []).length === 0) throw new Error("post Douyin tidak memuat media");
  return note;
}

export async function downloadBytes(mediaUrl, maxBytes = 0) {
  mediaUrl = String(mediaUrl || "").trim();
  if (!mediaUrl) throw new Error("URL media kosong");
  const res = await httpFetch(mediaUrl, {
    headers: { "User-Agent": mobileUA, "Accept": "*/*", "Referer": "https://www.douyin.com/" },
  });
  if (!res.ok && res.status !== 206) throw new Error(`unduhan media gagal: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (maxBytes > 0 && buf.length > maxBytes) throw new Error(`ukuran media melebihi batas`);
  return buf;
}
