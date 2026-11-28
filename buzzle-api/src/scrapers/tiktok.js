const mobileUA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const browserUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const httpFetch = globalThis.fetch;

const idRe = /\/(?:video|v|photo)\/(\d{15,22})/i;
const bareIdRe = /^\d{15,22}$/;
const frontityRe = /<script id="__FRONTITY_CONNECT_STATE__" type="application\/json">(.*?)<\/script>/s;
const apiDataRe = /<script id="api-data" type="application\/json">(.*?)<\/script>/s;

function extractId(raw) {
  raw = String(raw || "").trim();
  if (!raw) return "";
  const m = raw.match(idRe);
  if (m) return m[1];
  if (bareIdRe.test(raw)) return raw;
  return "";
}

async function resolve(raw) {
  raw = String(raw || "").trim();
  if (!raw) throw new Error("link TikTok tidak valid");
  const found = extractId(raw);
  if (found) return { id: found, pageURL: raw };
  if (!raw.includes("://")) raw = "https://" + raw;
  const res = await httpFetch(raw, { headers: { "User-Agent": browserUA, "Referer": "https://www.tiktok.com/" }, redirect: "follow" });
  await res.text().catch(()=>{});
  const pageURL = res.url || raw;
  const fid = extractId(pageURL);
  if (fid) return { id: fid, pageURL };
  throw new Error("link TikTok tidak valid");
}

function firstURL(list) { for (const v of list || []) if (v && String(v).trim()) return v; return ""; }
function firstNonEmpty(...vals){ for(const v of vals) if(v && String(v).trim()) return v; return ""; }
function formatDuration(seconds){ seconds = Number(seconds)||0; if(seconds<=0) return "00:00"; const h=Math.floor(seconds/3600); const m=Math.floor((seconds%3600)/60); const s=seconds%60; if(h>0) return `${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`; return `${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`; }
function formatUploadDate(unix){ if(!unix) return ""; return new Date(unix*1000).toISOString().replace("T"," ").slice(0,19)+" UTC"; }
function determineResolution(ratio,width,height){ const lower=String(ratio||"").toLowerCase(); if(ratio && (lower.includes("p")||lower.includes("k"))) return ratio; let min=width; if(height<min) min=height; if(min<=0) return ""; if(min>=1080) return "1080p"; if(min>=720) return "720p"; if(min>=480) return "480p"; if(min>=360) return "360p"; return `${width}x${height}`; }
function buildTitle(desc, author){ const line = String(desc||"").split("\n")[0].trim(); if(line) return line; if(author) return `Video by @${author}`; return "TikTok Post"; }

function pickBestBitrate(bitrateInfo) {
  let best = null;
  for (const br of bitrateInfo || []) {
    const pa = br?.PlayAddr || br?.playAddr || {};
    const url = firstURL(pa.UrlList || pa.urlList);
    if (!url) continue;
    const width = Number(pa.Width || pa.width) || 0;
    const height = Number(pa.Height || pa.height) || 0;
    const shortSide = width > 0 && height > 0 ? Math.min(width, height) : Math.max(width, height);
    const bitrate = Number(br?.Bitrate || br?.bitrate) || 0;
    const size = Number(pa.DataSize || pa.dataSize) || 0;
    const isH264 = /h264|avc/i.test(String(br?.CodecType || br?.codecType || ""));
    if (
      !best ||
      shortSide > best.shortSide ||
      (shortSide === best.shortSide && isH264 !== best.isH264 && isH264) ||
      (shortSide === best.shortSide && isH264 === best.isH264 && bitrate > best.bitrate)
    ) {
      best = { url, width, height, shortSide, bitrate, size, isH264 };
    }
  }
  return best;
}

function toMetadataApi(item) {
  const photos = [];
  for (const img of item.imagePost?.images || []) {
    const u = firstNonEmpty(
      firstURL(img.imageURL?.urlList),
      firstURL(img.urlList),
      firstURL(img.displayImage?.urlList)
    );
    if (u) photos.push(u);
  }
  const v = item.video || {};
  const bestBr = pickBestBitrate(v.bitrateInfo);
  const baseWidth = Number(v.width) || 0;
  const baseHeight = Number(v.height) || 0;
  const baseShort = baseWidth > 0 && baseHeight > 0 ? Math.min(baseWidth, baseHeight) : 0;
  const useBestBr = Boolean(bestBr && (bestBr.shortSide >= baseShort || !firstNonEmpty(v.playAddr, v.downloadAddr)));
  const videoURL = useBestBr ? bestBr.url : firstNonEmpty(v.playAddr, v.downloadAddr);
  const width = (useBestBr && bestBr.width) || baseWidth;
  const height = (useBestBr && bestBr.height) || baseHeight;
  const size = useBestBr ? bestBr.size : 0;
  const author = item.author?.uniqueId || "";
  const audioURL = typeof item.music?.playUrl === "string"
    ? item.music.playUrl.trim()
    : firstNonEmpty(firstURL(item.music?.playUrl?.UrlList), firstURL(item.music?.playUrl?.urlList));
  const hashtags = [];
  for (const tag of item.challenges || []) {
    if (tag?.title) hashtags.push(tag.title);
  }
  for (const extra of item.textExtra || []) {
    if (extra?.hashtagName) hashtags.push(extra.hashtagName);
  }
  return {
    id: item.id || "",
    author,
    nickname: item.author?.nickname || "",
    avatar: firstNonEmpty(
      item.author?.avatarThumb,
      item.author?.avatarMedium,
      item.author?.avatarLarger
    ),
    hashtags,
    title: buildTitle(item.desc || "", author),
    description: item.desc || "",
    created_at: Number(item.createTime)
      ? new Date(Number(item.createTime) * 1000).toISOString()
      : "",
    duration: Number(v.duration) || 0,
    formatted_duration: formatDuration(Number(v.duration) || 0),
    resolution: determineResolution("", width, height),
    width,
    height,
    size,
    thumbnail: firstNonEmpty(v.cover, v.originCover, v.dynamicCover),
    upload_date: formatUploadDate(Number(item.createTime) || 0),
    views: Number(item.stats?.playCount) || 0,
    likes: Number(item.stats?.diggCount) || 0,
    comments: Number(item.stats?.commentCount) || 0,
    shares: Number(item.stats?.shareCount) || 0,
    video_url: photos.length ? "" : videoURL,
    audio_url: audioURL,
    music: audioURL ? { title: item.music?.title || "", author: item.music?.author || "", url: audioURL } : null,
    photos,
  };
}

function toMetadataEmbed(d) {
  const photos = [];
  if (d.imagePostInfo && Array.isArray(d.imagePostInfo.displayImages)) {
    for (const img of d.imagePostInfo.displayImages) {
      const u = firstURL(img.urlList);
      if (u) photos.push(u);
    }
  }
  const author = d.authorInfos?.uniqueId || "";
  const duration = d.itemInfos?.video?.videoMeta?.duration || 0;
  const width = d.itemInfos?.video?.videoMeta?.width || 0;
  const height = d.itemInfos?.video?.videoMeta?.height || 0;
  const audioURL = firstNonEmpty(firstURL(d.musicInfos?.playUrl));
  let thumbnail = firstNonEmpty(firstURL(d.itemInfos?.coversOrigin), firstURL(d.itemInfos?.covers));
  if (!thumbnail && photos.length) thumbnail = photos[0];
  return {
    id: d.itemInfos?.id || "",
    author,
    nickname: d.authorInfos?.nickName || "",
    avatar: "",
    hashtags: [],
    title: buildTitle(d.itemInfos?.text || "", author),
    description: d.itemInfos?.text || "",
    created_at: Number(d.itemInfos?.createTime)
      ? new Date(Number(d.itemInfos.createTime) * 1000).toISOString()
      : "",
    duration,
    formatted_duration: formatDuration(duration),
    resolution: determineResolution("", width, height),
    width,
    height,
    size: 0,
    thumbnail,
    upload_date: formatUploadDate(Number(d.itemInfos?.createTime) || 0),
    views: Number(d.itemInfos?.playCount) || 0,
    likes: Number(d.itemInfos?.diggCount) || 0,
    comments: Number(d.itemInfos?.commentCount) || 0,
    shares: Number(d.itemInfos?.shareCount) || 0,
    video_url: photos.length ? "" : firstURL(d.itemInfos?.video?.urls),
    audio_url: audioURL,
    music: audioURL ? { title: d.musicInfos?.musicName || "", author: d.musicInfos?.authorName || "", url: audioURL } : null,
    photos,
  };
}

async function fetchDirect(pageURL, id) {
  // Query `_r`/`_t` dari redirect link pendek memicu halaman shell tanpa api-data.
  const canonicalURL = pageURL.replace(/[?#].*$/, "");
  const res = await httpFetch(canonicalURL, {
    headers: {
      "User-Agent": mobileUA,
      "Accept": "text/html,application/xhtml+xml",
      "Accept-Language": "en-US,en;q=0.9",
      "Referer": "https://www.tiktok.com/",
    },
  });
  if (res.status === 404 || res.status === 410) throw new Error("post TikTok tidak tersedia");
  if (!res.ok) throw new Error(`halaman TikTok membalas HTTP ${res.status}`);
  const body = await res.text();
  const m = body.match(apiDataRe);
  if (!m) throw new Error("halaman TikTok tidak memuat data post");
  let state;
  try {
    state = JSON.parse(m[1]);
  } catch {
    throw new Error("gagal membaca data halaman TikTok");
  }
  const item = state?.videoDetail?.itemInfo?.itemStruct;
  if (!item) throw new Error("post TikTok tidak tersedia");
  if (item.id && String(item.id) !== String(id)) throw new Error("halaman TikTok mengembalikan post lain");
  const md = toMetadataApi(item);
  if (!md.video_url && md.photos.length === 0) throw new Error("post TikTok tidak memuat media");
  md.cookie = (res.headers.getSetCookie ? res.headers.getSetCookie() : [])
    .map((value) => value.split(";")[0])
    .join("; ");
  return md;
}

async function fetchEmbed(id) {
  const res = await httpFetch(`https://www.tiktok.com/embed/${id}`, { headers: { "User-Agent": browserUA, "Accept": "text/html,application/xhtml+xml", "Referer": "https://www.tiktok.com/" } });
  if (res.status === 404 || res.status === 400) throw new Error("post TikTok tidak tersedia");
  if (!res.ok) throw new Error(`halaman embed membalas HTTP ${res.status}`);
  const body = await res.text();
  const m = body.match(frontityRe);
  if (!m) throw new Error("halaman embed tidak memuat data post");
  let state;
  try { state = JSON.parse(m[1]); } catch (e) { throw new Error("gagal membaca state halaman embed"); }
  let videoData = null;
  const src = state?.source?.data || {};
  for (const key of Object.keys(src)) {
    if (!key.startsWith("/embed/")) continue;
    const route = src[key];
    if (route && route.videoData) { videoData = route.videoData; break; }
    if (route && route.isError) throw new Error("post TikTok tidak tersedia");
  }
  if (!videoData) throw new Error("data post tidak ditemukan pada halaman embed");
  const md = toMetadataEmbed(videoData);
  if (md.id && md.id !== id) throw new Error(`halaman embed mengembalikan post lain (${md.id})`);
  md.cookie = (res.headers.getSetCookie ? res.headers.getSetCookie() : [])
    .map((value) => value.split(";")[0])
    .join("; ");
  return md;
}

export async function fetch(raw) {
  const { id, pageURL } = await resolve(raw);
  try {
    return await fetchDirect(pageURL, id);
  } catch (directErr) {
    try {
      return await fetchEmbed(id);
    } catch {
      throw directErr;
    }
  }
}

export async function downloadBytes(mediaUrl, maxBytes = 0) {
  mediaUrl = String(mediaUrl || "").trim();
  if (!mediaUrl) throw new Error("URL media kosong");
  const res = await httpFetch(mediaUrl, { headers: { "User-Agent": browserUA, "Accept": "*/*", "Referer": "https://www.tiktok.com/" } });
  if (!res.ok && res.status !== 206) throw new Error(`unduhan media gagal: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (maxBytes > 0 && buf.length > maxBytes) throw new Error(`ukuran media melebihi batas`);
  return buf;
}
