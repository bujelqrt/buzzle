import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";

const mobileUA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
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



const musicBase = "https://music.youtube.com";
const apiKey = "AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30";
const webVersion = "1.20261115.14.00";
const browserUA = "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0";
const visionosUA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";


const videoIdRe = /^[A-Za-z0-9_-]{11}$/;

let visitorCache = { value: "", exp: 0 };

function parseVideoId(raw) {
  raw = String(raw || "").trim();
  if (videoIdRe.test(raw)) return raw;
  let u;
  try { u = new URL(raw); } catch { throw new Error("tautan YouTube tidak valid"); }
  const host = u.hostname.replace(/^www\./, "").replace(/^m\./, "");
  if (host === "youtu.be") {
    const id = u.pathname.split("/").filter(Boolean)[0];
    if (videoIdRe.test(id)) return id;
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com" || host === "music.youtube.com") {
    const v = u.searchParams.get("v");
    if (videoIdRe.test(v)) return v;
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length >= 2 && ["shorts","embed","live","v"].includes(parts[0]) && videoIdRe.test(parts[1])) return parts[1];
  }
  throw new Error("tautan YouTube tidak valid");
}

async function getVisitorData(refresh = false) {
  if (!refresh && visitorCache.value && Date.now() < visitorCache.exp) return visitorCache.value;
  const res = await fetch(musicBase + "/", { headers: { "User-Agent": browserUA, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" } });
  if (!res.ok) throw new Error(`halaman YouTube Music membalas HTTP ${res.status}`);
  const text = await res.text();
  const m = text.match(/"visitorData":"([^"]+)"/);
  if (!m) throw new Error("visitorData YouTube Music tidak ditemukan");
  visitorCache = { value: m[1], exp: Date.now() + 3600*1000 };
  return m[1];
}

async function callInnerTube(endpoint, payload, client) {
  const url = `${musicBase}/youtubei/v1/${endpoint}?key=${apiKey}`;
  const body = { ...payload, context: { client } };
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": browserUA, "Accept": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`InnerTube HTTP ${res.status}`);
  return await res.json();
}

async function fetchPlayer(videoId, visitor) {
  const client = {
    clientName: "VISIONOS",
    clientVersion: "1.02",
    deviceMake: "Apple",
    deviceModel: "RealityDevice17,1",
    userAgent: visionosUA,
    osName: "visionOS",
    osVersion: "26.5.23O471",
    hl: "en",
    gl: "US",
  };
  if (visitor) client.visitorData = visitor;
  const payload = {
    videoId,
    contentCheckOk: true,
    racyCheckOk: true,
    playbackContext: { contentPlaybackContext: { html5Preference: "HTML5_PREF_WANTS" } },
  };
  const json = await callInnerTube("player", payload, client);
  return json;
}

function baseMime(m) { return String(m || "").split(";")[0].trim(); }

function pickAudioFormat(formats) {
  // prefer audio/mp4
  let best = null;
  for (const f of formats || []) {
    if (!f.url) continue;
    if (baseMime(f.mimeType) === "audio/mp4") {
      if (!best || Number(f.bitrate||0) > Number(best.bitrate||0)) best = f;
    }
  }
  if (best) return best;
  // any audio
  for (const f of formats || []) {
    if (f.url && baseMime(f.mimeType).startsWith("audio/")) return f;
  }
  return null;
}

function pickVideoFormat(formats, maxBytes, audioSize) {
  const videos = (formats || []).filter(f => f.url && baseMime(f.mimeType) === "video/mp4");
  if (!videos.length) return null;
  const cap = maxBytes > 0 ? maxBytes - audioSize : 0;
  videos.sort((a,b) =>
    (Number(b.height) || 0) - (Number(a.height) || 0) ||
    (Number(b.averageBitrate || b.bitrate) || 0) - (Number(a.averageBitrate || a.bitrate) || 0)
  );
  let smallest = null;
  for (const f of videos) {
    const size = Number(f.contentLength) || 0;
    if (size <= 0) continue;
    smallest = f;
    if (cap > 0 && size <= cap) return f;
  }
  return smallest;
}

const CHUNK_BYTES = 2 * 1024 * 1024;
const mediaHeaders = {
  "User-Agent": browserUA,
  Accept: "*/*",
  Referer: "https://www.youtube.com/",
};

async function downloadToBuffer(url, maxBytes, totalSize = 0) {
  // Unduhan penuh tanpa Range ditahan YouTube (~170 KB/s). Potongan 2 MB
  // memakai Range sehingga tetap cepat.
  if (totalSize > 0) {
    const chunks = [];
    let offset = 0;
    while (offset < totalSize) {
      const end = Math.min(offset + CHUNK_BYTES - 1, totalSize - 1);
      const res = await httpFetch(url, {
        headers: { ...mediaHeaders, Range: `bytes=${offset}-${end}` },
      });
      if (!res.ok && res.status !== 206) throw new Error(`download failed HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length) throw new Error("download YouTube terputus");
      if (maxBytes > 0 && offset + buf.length > maxBytes) {
        throw new Error(`ukuran media melebihi batas ${maxBytes} byte`);
      }
      chunks.push(buf);
      offset += buf.length;
      if (res.status === 200) break; // server mengabaikan Range dan mengirim file penuh
    }
    return Buffer.concat(chunks);
  }

  const res = await httpFetch(url, { headers: mediaHeaders });
  if (!res.ok && res.status !== 206) throw new Error(`download failed HTTP ${res.status}`);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (maxBytes > 0 && total > maxBytes) {
      await reader.cancel();
      throw new Error(`ukuran media melebihi batas ${maxBytes} byte`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

function runFfmpeg(videoPath, audioPath, outPath) {
  return new Promise((resolve, reject) => {
    const args = ["-hide_banner","-loglevel","error","-i",videoPath,"-i",audioPath,"-c","copy","-movflags","+faststart","-f","mp4",outPath,"-y"];
    const p = spawn("ffmpeg", args);
    let stderr = "";
    p.stderr.on("data", d => stderr += d.toString());
    p.on("close", code => {
      if (code !== 0) reject(new Error(stderr || `ffmpeg exit ${code}`));
      else resolve();
    });
    p.on("error", reject);
  });
}

function selectFormats(player, maxBytes) {
  const formats = player?.streamingData?.adaptiveFormats || [];
  const audioFormat = pickAudioFormat(formats);
  if (!audioFormat) throw new Error("YouTube tidak menyediakan audio MP4");
  if (baseMime(audioFormat.mimeType) !== "audio/mp4") throw new Error("YouTube tidak menyediakan audio MP4");
  const audioSize = Number(audioFormat.contentLength) || 0;
  const videoFormat = pickVideoFormat(formats, maxBytes, audioSize);
  if (!videoFormat) throw new Error("YouTube tidak menyediakan video MP4");
  return { videoFormat, audioFormat, audioSize };
}

// Metadata + URL format saja, tanpa mengunduh media. Dipakai saat resolve agar
// cepat dan tidak menahan seluruh video di memori sebelum user menekan download.
export async function fetchInfo(raw, maxBytes = 0) {
  if (maxBytes <= 0) maxBytes = 15 * 1024 * 1024;
  const videoId = parseVideoId(raw);
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    let visitor;
    try { visitor = await getVisitorData(attempt > 0); } catch (e) { lastErr = e; continue; }
    let player;
    try { player = await fetchPlayer(videoId, visitor); } catch (e) { throw e; }
    const status = player?.playabilityStatus?.status;
    if (status !== "OK") {
      const reason = player?.playabilityStatus?.reason || status;
      lastErr = new Error(`YouTube menolak pemutaran: ${reason}`);
      if (attempt === 0 && String(reason).toLowerCase().includes("sign in")) continue;
      throw lastErr;
    }
    const { videoFormat, audioFormat, audioSize } = selectFormats(player, maxBytes);
    const videoSize = Number(videoFormat.contentLength) || 0;
    if (maxBytes > 0 && videoSize > 0 && videoSize + audioSize > maxBytes) {
      throw new Error("video YouTube melebihi batas ukuran");
    }
    const details = player.videoDetails || {};
    const micro = player.microformat?.playerMicroformatRenderer || {};
    return {
      video_id: videoId,
      title: details.title || "",
      author: details.author || "",
      duration: Number(details.lengthSeconds) || 0,
      description: details.shortDescription || "",
      published_at: micro.publishDate || micro.uploadDate || "",
      views: Number.isFinite(Number(details.viewCount)) ? Number(details.viewCount) : null,
      mime_type: "video/mp4",
      size: videoSize + audioSize,
      formats: {
        videoURL: videoFormat.url,
        audioURL: audioFormat.url,
        videoSize,
        audioSize,
        videoWidth: Number(videoFormat.width) || 0,
        videoHeight: Number(videoFormat.height) || 0,
      },
    };
  }
  throw lastErr || new Error("gagal mengambil info YouTube");
}

export async function downloadInfo(info, maxBytes = 0) {
  if (maxBytes <= 0) maxBytes = 15 * 1024 * 1024;
  const videoURL = info?.formats?.videoURL;
  const audioURL = info?.formats?.audioURL;
  if (!videoURL || !audioURL) throw new Error("format YouTube tidak lengkap");
  const [videoData, audioData] = await Promise.all([
    downloadToBuffer(videoURL, maxBytes, Number(info?.formats?.videoSize) || 0),
    downloadToBuffer(audioURL, maxBytes, Number(info?.formats?.audioSize) || 0),
  ]);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-"));
  const videoPath = path.join(dir, "video.mp4");
  const audioPath = path.join(dir, "audio.m4a");
  const outPath = path.join(dir, "out.mp4");
  await fs.writeFile(videoPath, videoData);
  await fs.writeFile(audioPath, audioData);
  try {
    await runFfmpeg(videoPath, audioPath, outPath);
  } catch (e) {
    await fs.rm(dir, { recursive: true, force: true });
    throw e;
  }
  const merged = await fs.readFile(outPath);
  await fs.rm(dir, { recursive: true, force: true });
  if (merged.length > maxBytes) throw new Error("video hasil gabungan melebihi batas");
  return merged;
}

export async function fetchVideo(raw, maxBytes = 0) {
  const info = await fetchInfo(raw, maxBytes);
  const data = await downloadInfo(info, maxBytes);
  return { ...info, data };
}

// Audio only
export async function fetchAudio(raw, maxBytes = 0) {
  if (maxBytes <= 0) maxBytes = 15 * 1024 * 1024;
  const videoId = parseVideoId(raw);
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    let visitor;
    try { visitor = await getVisitorData(attempt > 0); } catch (e) { lastErr = e; continue; }
    let player;
    try { player = await fetchPlayer(videoId, visitor); } catch (e) { throw e; }
    const status = player?.playabilityStatus?.status;
    if (status !== "OK") {
      const reason = player?.playabilityStatus?.reason || status;
      lastErr = new Error(`YouTube Music menolak pemutaran: ${reason}`);
      if (attempt === 0 && String(reason).toLowerCase().includes("sign in")) continue;
      throw lastErr;
    }
    const formats = player?.streamingData?.adaptiveFormats || [];
    const format = pickAudioFormat(formats);
    if (!format) throw new Error("YouTube Music tidak menyediakan format audio langsung");
    const data = await downloadToBuffer(format.url, maxBytes);
    const mime = baseMime(format.mimeType);
    // normalize not implemented; return as is
    const details = player.videoDetails || {};
    return {
      video_id: videoId,
      title: details.title || "",
      author: details.author || "",
      duration: Number(details.lengthSeconds) || 0,
      mime_type: mime,
      data,
    };
  }
  throw lastErr || new Error("gagal mengambil audio YouTube Music");
}
