const browserUA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const httpFetch = globalThis.fetch;

const statusRe = /\/status(?:es)?\/(\d+)/i;
const dimRe = /\/(\d{2,4})x(\d{2,4})\//;

function extractStatusId(raw) {
  const m = String(raw || "").match(statusRe);
  return m ? m[1] : "";
}

function syndicationToken(id) {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
}

function parseDimsFromUrl(url, fallbackW = 0, fallbackH = 0) {
  const m = String(url || "").match(dimRe);
  if (m) return { width: Number(m[1]) || 0, height: Number(m[2]) || 0 };
  return { width: Number(fallbackW) || 0, height: Number(fallbackH) || 0 };
}

function collectMp4Variants(variants, thumbnail, duration, origW, origH) {
  const mp4s = [];
  for (const v of variants || []) {
    const ct = String(v?.content_type || v?.type || "").toLowerCase();
    const url = String(v?.url || v?.src || "").trim();
    if (!url || !ct.includes("mp4")) continue;
    const { width, height } = parseDimsFromUrl(url, origW, origH);
    const shortSide = width > 0 && height > 0 ? Math.min(width, height) : Math.max(width, height);
    mp4s.push({
      url,
      video: true,
      mime: "video/mp4",
      thumbnail,
      width,
      height,
      duration,
      bitrate: Number(v?.bitrate) || 0,
      shortSide,
    });
  }
  mp4s.sort((a, b) => b.shortSide - a.shortSide || b.bitrate - a.bitrate);

  const seen = new Set();
  const deduped = [];
  for (const item of mp4s) {
    const key = item.width && item.height ? `${item.width}x${item.height}` : item.url;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }
  return deduped;
}

export async function fetch(raw, mediaType = "") {
  const id = extractStatusId(raw);
  if (!id) throw new Error("link X tidak valid");

  const token = syndicationToken(id);
  const endpoint = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${token}`;
  const res = await httpFetch(endpoint, {
    headers: {
      "User-Agent": browserUA,
      Accept: "application/json",
      Referer: "https://platform.twitter.com/",
    },
  });
  if (res.status === 404 || res.status === 410) {
    throw new Error("post X tidak tersedia atau privat");
  }
  if (!res.ok) throw new Error(`X syndication HTTP ${res.status}`);

  const text = await res.text();
  let tweet;
  try {
    tweet = text ? JSON.parse(text) : null;
  } catch {
    throw new Error("gagal membaca data post X");
  }
  if (!tweet || tweet.__typename === "TweetTombstone" || !tweet.id_str) {
    throw new Error("post X tidak tersedia atau privat");
  }

  const allMedia = [];
  const details = Array.isArray(tweet.mediaDetails) ? tweet.mediaDetails : [];

  for (const m of details) {
    const type = String(m?.type || "").toLowerCase();
    if (type === "video" || type === "animated_gif") {
      const duration = Math.round((Number(m?.video_info?.duration_millis) || 0) / 1000);
      const thumb = String(m?.media_url_https || "");
      const origW = Number(m?.original_info?.width) || 0;
      const origH = Number(m?.original_info?.height) || 0;
      const variants = collectMp4Variants(m?.video_info?.variants, thumb, duration, origW, origH);
      allMedia.push(...variants);
    } else if (type === "photo" && m?.media_url_https) {
      allMedia.push({
        url: String(m.media_url_https),
        video: false,
        mime: "image/jpeg",
        width: Number(m?.original_info?.width) || 0,
        height: Number(m?.original_info?.height) || 0,
      });
    }
  }

  if (allMedia.length === 0 && tweet.video?.variants) {
    const duration = Math.round((Number(tweet.video.durationMs) || 0) / 1000);
    allMedia.push(
      ...collectMp4Variants(tweet.video.variants, String(tweet.video.poster || ""), duration, 0, 0)
    );
  }
  if (allMedia.length === 0 && Array.isArray(tweet.photos)) {
    for (const p of tweet.photos) {
      if (p?.url) {
        allMedia.push({
          url: String(p.url),
          video: false,
          mime: "image/jpeg",
          width: Number(p.width) || 0,
          height: Number(p.height) || 0,
        });
      }
    }
  }

  const filtered = allMedia.filter((m) => {
    if (mediaType === "video") return m.video;
    if (mediaType === "image") return !m.video;
    return true;
  });

  const user = tweet.user || {};
  const screenName = user.screen_name || "";
  const avatar = String(user.profile_image_url_https || "").replace("_normal.", "_400x400.");
  const createdUnix = tweet.created_at ? Math.floor(Date.parse(tweet.created_at) / 1000) || 0 : 0;

  return {
    id: tweet.id_str || id,
    url: screenName ? `https://x.com/${screenName}/status/${id}` : `https://x.com/i/status/${id}`,
    text: tweet.text || "",
    author: {
      screen_name: screenName,
      name: user.name || "",
      avatar,
    },
    likes: Number(tweet.favorite_count) || 0,
    retweets: 0,
    views: null,
    replies: Number.isFinite(Number(tweet.conversation_count))
      ? Number(tweet.conversation_count)
      : null,
    created_at: tweet.created_at || "",
    created_unix: createdUnix,
    media: filtered,
  };
}

export async function downloadBytes(mediaUrl, maxBytes = 0) {
  mediaUrl = String(mediaUrl || "").trim();
  if (!mediaUrl) throw new Error("URL media kosong");
  const res = await httpFetch(mediaUrl, {
    headers: { "User-Agent": browserUA, Referer: "https://x.com/" },
  });
  if (!res.ok && res.status !== 206) throw new Error(`unduhan media gagal: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (maxBytes > 0 && buf.length > maxBytes) throw new Error("ukuran media melebihi batas");
  return buf;
}
