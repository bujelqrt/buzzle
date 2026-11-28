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




const urlRe = /https?:\/\/(?:www\.|m\.|web\.|lm\.)?(?:facebook\.com|fb\.watch|fb\.com|fb\.me)\/[^\s"'<>]+/i;
const shareRe = /^[A-Za-z0-9]{8,20}$/;

function extractUrl(input) {
  input = String(input || "").trim();
  if (!input) return "";
  const m = input.match(urlRe);
  if (m) return m[0].replace(/[.,)]+$/, "");
  if (shareRe.test(input)) return `https://www.facebook.com/share/p/${input}/`;
  return "";
}

function jsonStringField(page, key) {
  const re = new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)"`);
  const m = page.match(re);
  if (!m) return "";
  try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
}
function metaContent(page, property) {
  const re = new RegExp(`<meta[^>]+(?:property|name)="${property}"[^>]+content="([^"]*)"`);
  const m = page.match(re);
  return m ? m[1] : "";
}
function decodeText(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ");
}
function parseCount(page, ...patterns) {
  for (const p of patterns) {
    const m = page.match(p);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n)) return n;
    }
  }
  return 0;
}
function albumImages(page) {
  const startRe = /"all_subattachments":\{"count":\d+,"nodes":\[/;
  const m = page.match(startRe);
  if (!m) return [];
  let block = page.slice(m.index);
  const end = block.indexOf("}],");
  if (end > 0) block = block.slice(0, end + 3);
  const seen = new Set();
  const images = [];
  const add = (raw) => {
    let u = raw.trim();
    try { u = JSON.parse(`"${raw}"`); } catch {}
    u = u.trim();
    if (!u || seen.has(u)) return;
    seen.add(u); images.push(u);
  };
  const viewerRe = /"viewer_image":\{"height":(\d+),"width":(\d+),"uri":"((?:[^"\\]|\\.)*)"/g;
  let mm;
  const viewerMatches = [...block.matchAll(viewerRe)];
  if (viewerMatches.length) {
    for (const v of viewerMatches) add(v[3]);
    return images;
  }
  const imgRe = /"image":\{"uri":"((?:[^"\\]|\\.)*)"/g;
  for (const v of block.matchAll(imgRe)) add(v[1]);
  return images;
}

export async function fetch(raw) {
  const target = extractUrl(raw);
  if (!target) throw new Error("link Facebook tidak valid");
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise(r => setTimeout(r, 1500));
    try {
      const res = await httpFetch(target, {
        headers: {
          "User-Agent": browserUA,
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          "Upgrade-Insecure-Requests": "1",
          "Sec-Fetch-Dest": "document",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Site": "none",
          "Cookie": "wd=1920x1080; _fbp=fb.1.1758800000000.1234567890",
        },
        redirect: "follow",
      });
      if (!res.ok) { lastErr = new Error(`HTTP ${res.status}`); continue; }
      const page = await res.text();
      if (!page.includes("<title>")) { lastErr = new Error("halaman tidak memuat konten"); continue; }
      const permalink = res.url || target;
      const md = parse(page, permalink);
      if (md.type === "none") throw new Error("tidak ada media publik yang bisa diunduh");
      return md;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("gagal membuka halaman Facebook");
}

function parse(page, permalink) {
  const hd = jsonStringField(page, "browser_native_hd_url");
  const sd = jsonStringField(page, "browser_native_sd_url");
  let title = decodeText(metaContent(page, "og:title"));
  if (!title) {
    const m = page.match(/<title>([^<]*)/);
    if (m) title = decodeText(m[1]);
  }
  title = title.trim().replace(/\s*\|\s*Facebook\s*$/, "");
  const description = decodeText(metaContent(page, "og:description")).trim();
  const poster = decodeText(metaContent(page, "og:image")).trim();
  const ogURL = metaContent(page, "og:url");
  const publishedAt = parseCount(page, /"publish_time":(\d+)/, /"creation_time":(\d+)/);
  const views = parseCount(page, /"video_post_view_count":(\d+)/, /"play_count":(\d+)/);
  let images = albumImages(page);
  const isPhoto = !hd && !sd && !!poster && (/\"__typename\":\"Photo\"|\"photo_id\"/.test(page) || /"all_subattachments":\{"count":\d+,"nodes":\[/.test(page));
  if (!hd && !sd && !isPhoto) {
    return { type: "none", title, caption: description, permalink };
  }
  if (!images.length && poster) images = [poster];
  // author parse simplified
  let username = "", fullname = title, profileURL = "";
  // group detection
  const groupMatch = permalink.match(/facebook\.com\/groups\/([^/?#]+)/) || ogURL.match(/facebook\.com\/groups\/([^/?#]+)/);
  if (groupMatch) {
    const groupNameMatch = page.match(/"group_name":"((?:[^"\\]|\\.)*)"/);
    let groupName = groupNameMatch ? JSON.parse(`"${groupNameMatch[1]}"`) : "";
    if (!groupName) groupName = title.split(" | ")[0].trim();
    return {
      type: (hd||sd) ? "video" : "image",
      title, caption: description || title, username: "group:" + decodeURIComponent(groupMatch[1]),
      fullname: groupName, profile_url: `https://www.facebook.com/groups/${groupMatch[1]}`,
      permalink, likes: parseCount(page, /"reaction_count":\{"count":(\d+)/, /"i18n_reaction_count":"(\d+)"/),
      comments: parseCount(page, /"comments":\{"total_count":(\d+)\}/, /"total_comment_count":(\d+)/),
      views: views > 0 ? views : null,
      published_at: publishedAt > 0 ? publishedAt : "",
      poster, video_hd: hd, video_sd: sd, images,
    };
  }
  fullname = title;
  if (title.includes(" | ")) fullname = title.split(" | ")[1].trim();
  // og segment
  let ogSegment = "";
  const ogSegMatch = ogURL.match(/facebook\.com\/([A-Za-z][A-Za-z0-9._]{1,40})(?:\/|[?#]|$)/);
  if (ogSegMatch) ogSegment = ogSegMatch[1];
  const blacklist = new Set(["watch","share","reel","videos","photo","photo.php","video.php","permalink","groups","stories","marketplace","login","help"]);
  if (blacklist.has(ogSegment.toLowerCase())) ogSegment = "";
  let pathSegment = "";
  const pn = permalink.match(/facebook\.com\/([^/]+)\/(?:videos|reel|watch|photo)/);
  if (pn) pathSegment = pn[1];
  else {
    const pr = permalink.match(/facebook\.com\/([^/?#]+)/);
    if (pr) pathSegment = pr[1];
  }
  if (pathSegment && (blacklist.has(pathSegment.toLowerCase()) || /^\d+$/.test(pathSegment))) pathSegment = "";
  try { pathSegment = decodeURIComponent(pathSegment); } catch {}
  if (ogSegment) { username = ogSegment; profileURL = `https://www.facebook.com/${ogSegment}`; }
  else if (pathSegment) { username = pathSegment; profileURL = `https://www.facebook.com/${pathSegment}`; }
  else if (fullname) { username = fullname; profileURL = ogURL; }
  return {
    type: (hd||sd) ? "video" : "image",
    title, caption: firstNonEmpty(description, title), username, fullname, profile_url: profileURL,
    permalink,
    likes: parseCount(page, /"reaction_count":\{"count":(\d+)/, /"i18n_reaction_count":"(\d+)"/),
    comments: parseCount(page, /"comments":\{"total_count":(\d+)\}/, /"total_comment_count":(\d+)/),
    views: views > 0 ? views : null,
    published_at: publishedAt > 0 ? publishedAt : "",
    poster, video_hd: hd, video_sd: sd, images,
  };
}

function firstNonEmpty(...vals){ for(const v of vals) if(v && String(v).trim()) return v; return ""; }

export async function downloadBytes(mediaUrl, maxBytes = 0) {
  mediaUrl = String(mediaUrl || "").trim();
  if (!mediaUrl) throw new Error("URL media kosong");
  const res = await httpFetch(mediaUrl, { headers: { "User-Agent": browserUA, "Referer": "https://www.facebook.com/", "Accept": "*/*" } });
  if (!res.ok && res.status !== 206) throw new Error(`unduhan media gagal: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (maxBytes > 0 && buf.length > maxBytes) throw new Error("ukuran media melebihi batas");
  return buf;
}
