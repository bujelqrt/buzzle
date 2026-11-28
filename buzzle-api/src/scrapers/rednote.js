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




const urlRe = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:xiaohongshu\.com|rednote\.com|xhslink\.com|xhslink\.cn)\/[^\s"'<>]*/i;
const noteIdRe = /\/(?:explore|discovery\/item)\/([a-f0-9]{24})/i;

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
function extractNoteId(raw) {
  const m = String(raw || "").match(noteIdRe);
  return m ? m[1] : "";
}
function toHttps(raw) {
  raw = String(raw || "").trim();
  if (!raw) return "";
  if (raw.startsWith("//")) return "https:" + raw;
  return raw.replace(/^http:\/\//i, "https://");
}
function firstNonEmpty(...vals){ for(const v of vals) if(v && String(v).trim()) return v; return ""; }
function obj(v){ return (v && typeof v === "object" && !Array.isArray(v)) ? v : null; }
function arr(v){ return Array.isArray(v) ? v : []; }
function str(v){
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  return "";
}
function num(v){
  if (typeof v === "number") return v;
  if (typeof v === "string") { const n = Number(v.trim()); return isNaN(n)?0:n; }
  return 0;
}

async function resolve(raw) {
  let current = raw;
  if (extractNoteId(current)) return current;
  for (let hop = 0; hop < 5; hop++) {
    const res = await httpFetch(current, {
      headers: { "User-Agent": mobileUA, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8" },
      redirect: "manual",
    });
    await res.text().catch(()=>{});
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new Error("link RedNote tidak valid");
      const base = new URL(current);
      const ref = new URL(loc, base);
      current = ref.toString();
      if (extractNoteId(current)) return current;
      continue;
    }
    // node fetch with manual redirect: res.url may be final if followed? We used manual, so check
    if (res.url && extractNoteId(res.url)) return res.url;
    throw new Error("link RedNote tidak valid");
  }
  throw new Error("link RedNote tidak valid");
}

async function getHTML(url, ua) {
  const res = await httpFetch(url, { headers: { "User-Agent": ua, "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9,zh-CN;q=0.8" } });
  if (!res.ok) throw new Error(`halaman RedNote membalas HTTP ${res.status}`);
  return await res.text();
}

function parseState(body) {
  const marker = "window.__INITIAL_STATE__";
  const idx = body.indexOf(marker);
  if (idx < 0) throw new Error("state RedNote tidak ditemukan");
  let rest = body.slice(idx + marker.length);
  const eq = rest.indexOf("=");
  if (eq < 0) throw new Error("state RedNote tidak ditemukan");
  rest = rest.slice(eq + 1);
  // replace new Set([...]) -> [...]
  rest = rest.replace(/new Set\((\[[^\]]*\])\)/g, "$1");
  rest = rest.replace(/\bundefined\b/g, "null");
  // parse first JSON object
  // find matching brace
  let depth = 0, start = -1, end = -1;
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i];
    if (c === "{") { if (depth === 0) start = i; depth++; }
    else if (c === "}") { depth--; if (depth === 0 && start >= 0) { end = i; break; } }
  }
  if (start < 0 || end < 0) throw new Error("state RedNote tidak ditemukan");
  const jsonStr = rest.slice(start, end + 1);
  return JSON.parse(jsonStr);
}

function objPath(root, ...keys) {
  let current = root;
  for (const key of keys) {
    current = obj(current?.[key]);
    if (!current) return null;
  }
  return current;
}

function noteFromState(state, noteID) {
  // noteData.data.noteData
  const noteData = objPath(state, "noteData", "data", "noteData");
  if (noteData && str(noteData.noteId)) {
    const comments = objPath(state, "noteData", "data", "commentData");
    return buildNote(noteData, arr(comments?.comments), noteID);
  }
  const detailMap = objPath(state, "note", "noteDetailMap");
  if (detailMap) {
    const entry = obj(detailMap[noteID]);
    if (entry) {
      const note = obj(entry.note);
      if (note && str(note.noteId)) return buildNote(note, arr(obj(entry.comments)?.list), noteID);
    }
    for (const v of Object.values(detailMap)) {
      const entry = obj(v);
      const note = obj(entry?.note);
      if (note && str(note.noteId)) return buildNote(note, arr(obj(entry.comments)?.list), noteID);
    }
  }
  return null;
}

function buildImages(note) {
  const list = arr(note.imageList);
  if (!list.length) return [];
  const out = [];
  for (const raw of list) {
    const im = obj(raw);
    if (!im) continue;
    const info = arr(im.infoList);
    let picked = "";
    for (const entry of info) {
      const e = obj(entry);
      const scene = str(e?.imageScene);
      if (scene === "H5_DTL" || scene === "WB_DFT") { picked = str(e?.url); break; }
    }
    if (!picked) picked = firstNonEmpty(str(im.urlDefault), str(im.urlPre), str(im.url));
    if (!picked && info.length) picked = str(obj(info[0])?.url);
    if (!picked) {
      const fid = str(im.fileId);
      if (fid) picked = `https://sns-img-bd.xhscdn.com/${fid}`;
    }
    const link = toHttps(picked);
    if (!link) continue;
    out.push({ url: link, width: Number(num(im.width)) || 0, height: Number(num(im.height)) || 0, live_url: livePhotoURL(im) });
  }
  return out;
}

function livePhotoURL(im) {
  const stream = obj(im.stream);
  if (!stream) return "";
  for (const value of Object.values(stream)) {
    const list = arr(value);
    if (!list.length) continue;
    const entry = obj(list[0]);
    const link = firstNonEmpty(str(entry?.masterUrl), str(entry?.master_url), firstOfArray(entry?.backupUrls), firstOfArray(entry?.backup_urls));
    if (link) return toHttps(link);
  }
  return "";
}
function firstOfArray(v) {
  for (const item of arr(v)) { const s = str(item); if (s) return s; }
  return "";
}

function buildVideos(note, images) {
  const video = obj(note.video);
  if (!video) return [];
  let mediaV2 = null;
  const rawMediaV2 = str(video.mediaV2);
  if (rawMediaV2.startsWith("{")) {
    try { mediaV2 = JSON.parse(rawMediaV2); } catch {}
  }
  let baseWidth = 0, baseHeight = 0;
  const meta = obj(mediaV2?.video);
  if (meta) { baseWidth = Number(num(meta.width)) || 0; baseHeight = Number(num(meta.height)) || 0; }
  if (!baseWidth && !baseHeight && images.length) { baseWidth = images[0].width; baseHeight = images[0].height; }

  const out = [];
  const seen = new Set();
  const push = (rawURL, width, height, codec, bitrate, size) => {
    const link = toHttps(rawURL);
    if (!link || seen.has(link)) return;
    seen.add(link);
    out.push({ url: link, width: Number(width)||0, height: Number(height)||0, codec: codec||"", bitrate: Number(bitrate)||0, size: Number(size)||0 });
  };
  const key = str(obj(video.consumer)?.originVideoKey);
  if (key) push(`https://sns-video-bd.xhscdn.com/${key}`, baseWidth, baseHeight, "original", 0, 0);

  let stream = objPath(video, "media", "stream");
  if (!stream) stream = obj(mediaV2?.stream);
  if (stream) {
    for (const [codecKey, value] of Object.entries(stream)) {
      for (const raw of arr(value)) {
        const entry = obj(raw);
        if (!entry) continue;
        const link = firstNonEmpty(str(entry.masterUrl), str(entry.master_url), firstOfArray(entry.backupUrls), firstOfArray(entry.backup_urls));
        push(link, Number(num(entry.width))||0, Number(num(entry.height))||0, firstNonEmpty(str(entry.videoCodec), str(entry.video_codec), codecKey), Number(num(entry.avgBitrate))||0, Number(num(entry.size))||0);
      }
    }
  }
  out.sort((a,b) => {
    const areaA = a.width*a.height, areaB = b.width*b.height;
    if (areaA !== areaB) return areaB - areaA;
    return (b.bitrate||0) - (a.bitrate||0);
  });
  return out;
}

function buildComments(list) {
  const out = [];
  for (const raw of list) {
    if (out.length >= 5) break;
    const comment = obj(raw);
    if (!comment) continue;
    const user = obj(comment.user) || {};
    let likes = Number(num(comment.likeViewCount)) || 0; // parseCount handles suffix; but skip complex
    // simple parseCount
    likes = parseCount(comment.likeViewCount);
    if (!likes) likes = parseCount(comment.likeCount);
    out.push({
      username: str(user.userId),
      nickname: firstNonEmpty(str(user.nickname), str(user.nickName)),
      text: str(comment.content),
      likes,
      replies: Number(num(comment.subCommentCount)) || 0,
      time: toSeconds(comment.time),
    });
  }
  return out;
}

function parseCount(v) {
  // basic numeric or string with suffix
  if (typeof v === "number") return Math.trunc(v);
  if (v && typeof v === "object") {
    // json number? already
  }
  const s = String(v ?? "").replace(/,/g, "").trim().replace(/\+$/, "");
  if (!s) return 0;
  let mult = 1;
  let numStr = s;
  const suffixes = { "万":1e4, "亿":1e8, "w":1e4, "W":1e4, "k":1e3, "K":1e3, "m":1e6, "M":1e6, "b":1e9, "B":1e9 };
  // check last char
  const last = s.slice(-1);
  if (suffixes[last]) { mult = suffixes[last]; numStr = s.slice(0,-1); }
  const n = Number(numStr.trim());
  if (isNaN(n)) return 0;
  return Math.trunc(n * mult);
}
function toSeconds(v) {
  const ms = Number(num(v)) || 0;
  if (ms <= 0) return 0;
  return Math.trunc(ms / 1000);
}

function uniqueTags(v) {
  const out = []; const seen = new Set();
  for (const raw of arr(v)) {
    const name = str(obj(raw)?.name);
    if (!name || seen.has(name)) continue;
    seen.add(name); out.push(name);
  }
  return out;
}

function noteDuration(note) {
  const video = obj(note.video);
  if (!video) return 0;
  const capa = obj(video.capa);
  if (capa) {
    const d = Number(num(capa.duration)) || 0;
    if (d > 0) return d;
  }
  const meta = objPath(video, "media", "video");
  if (meta) return Number(num(meta.duration)) || 0;
  return 0;
}

function buildNote(note, comments, fallbackID) {
  const images = buildImages(note);
  const videos = buildVideos(note, images);
  if (!images.length && !videos.length) return null;
  const kind = str(note.type);
  const isVideo = kind === "video" || (videos.length > 0 && kind !== "normal");
  const user = obj(note.user) || {};
  const interact = obj(note.interactInfo) || {};
  const id = firstNonEmpty(str(note.noteId), fallbackID);
  const userID = str(user.userId);
  const result = {
    type: "photo",
    id,
    url: `https://www.xiaohongshu.com/explore/${id}`,
    title: str(note.title),
    tags: uniqueTags(note.tagList),
    create_time: toSeconds(note.time),
    ip_location: str(note.ipLocation),
    user: {
      id: userID,
      username: userID,
      fullname: firstNonEmpty(str(user.nickName), str(user.nickname)),
      avatar: toHttps(str(user.avatar)),
    },
    stats: {
      likes: parseCount(interact.likedCount),
      collects: parseCount(interact.collectedCount),
      comments: parseCount(interact.commentCount),
      shares: parseCount(interact.shareCount),
    },
    comments: buildComments(comments),
    caption: "",
  };
  if (userID) result.user.url = `https://www.xiaohongshu.com/user/profile/${userID}`;
  result.caption = String(result.title || "").trim();
  const desc = str(note.desc);
  if (desc) {
    if (result.caption) result.caption += "\n\n";
    result.caption += desc;
  }
  if (images.length) result.cover = images[0].url;
  if (isVideo) {
    result.type = "video";
    result.video = videos;
    result.duration = noteDuration(note);
    if (!result.cover) result.cover = toHttps(str(obj(note.video)?.image));
    return result;
  }
  result.image = images;
  return result;
}

export async function fetch(raw) {
  const link = extractUrl(raw);
  if (!link) throw new Error("link RedNote tidak valid");
  const resolved = await resolve(link);
  const noteID = extractNoteId(resolved);
  if (!noteID) throw new Error("link RedNote tidak valid");
  const candidates = [
    { url: mobileDiscoveryURL(resolved, noteID), ua: mobileUA },
    { url: toHttps(resolved), ua: mobileUA },
    { url: toHttps(resolved), ua: browserUA },
  ];
  let lastErr;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (i > 0 && c.url === candidates[i-1].url && c.ua === candidates[i-1].ua) continue;
    try {
      const body = await getHTML(c.url, c.ua);
      const state = parseState(body);
      const note = noteFromState(state, noteID);
      if (!note) continue;
      if (!note.image?.length && !note.video?.length) { lastErr = new Error("post RedNote tidak memuat media"); continue; }
      return note;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("post RedNote tidak tersedia atau butuh login");
}

function mobileDiscoveryURL(raw, noteID) {
  try {
    const u = new URL(raw);
    u.protocol = "https:";
    u.host = "www.rednote.com";
    u.pathname = "/discovery/item/" + noteID;
    return u.toString();
  } catch {
    return `https://www.rednote.com/discovery/item/${noteID}`;
  }
}

export async function downloadBytes(mediaUrl, maxBytes = 0) {
  mediaUrl = String(mediaUrl || "").trim();
  if (!mediaUrl) throw new Error("URL media kosong");
  const res = await httpFetch(mediaUrl, { headers: { "User-Agent": mobileUA, "Accept": "*/*", "Referer": "https://www.rednote.com/" } });
  if (!res.ok && res.status !== 206) throw new Error(`unduhan media gagal: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (maxBytes > 0 && buf.length > maxBytes) throw new Error("ukuran media melebihi batas");
  return buf;
}
