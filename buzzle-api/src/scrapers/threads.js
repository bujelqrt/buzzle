const BOT_UA = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
export const REFERER = "https://www.threads.com/";
const FETCH_TIMEOUT_MS = 18_000;
const MAX_HTML_BYTES = 8 * 1024 * 1024;

const STATE_RE = /<script[^>]+type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;

function extractCode(rawUrl) {
  const m = String(rawUrl || "").match(/\/(?:post|t)\/([A-Za-z0-9_-]{5,30})/i);
  return m ? m[1] : "";
}

function unescapeJsonFragment(raw) {
  return String(raw || "")
    .replace(/\\\//g, "/")
    .replace(/\\n/g, "\n")
    .replace(/\\"/g, '"')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

async function readTextLimited(response, maxBytes) {
  if (!response.body) return "";
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      await response.body.cancel().catch(() => {});
      break;
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, Math.min(total, maxBytes)).toString("utf8");
}

function findPostNode(node, targetCode) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findPostNode(child, targetCode);
      if (hit) return hit;
    }
    return null;
  }

  if (
    node.post &&
    typeof node.post === "object" &&
    (!targetCode || node.post.code === targetCode) &&
    (node.post.pk || node.post.code)
  ) {
    return node.post;
  }

  if (
    targetCode &&
    node.code === targetCode &&
    ("media_type" in node || "caption" in node || "carousel_media" in node)
  ) {
    return node;
  }

  for (const key of Object.keys(node)) {
    const hit = findPostNode(node[key], targetCode);
    if (hit) return hit;
  }
  return null;
}

function parseFromStructuredJson(html, targetCode) {
  let fallback = null;
  for (const m of html.matchAll(STATE_RE)) {
    const raw = m[1];
    if (!raw || (!raw.includes('"thread_items"') && !raw.includes('"video_versions"') && !raw.includes('"image_versions2"'))) {
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const post = findPostNode(parsed, targetCode);
    if (post) {
      if (!targetCode || post.code === targetCode) return post;
      if (!fallback) fallback = post;
    }
  }
  return fallback;
}

function bestCandidate(candidates) {
  if (!Array.isArray(candidates) || !candidates.length) return null;
  let best = candidates[0];
  let bestArea = (Number(best?.width) || 0) * (Number(best?.height) || 0);
  for (const c of candidates) {
    if (!c?.url) continue;
    const area = (Number(c.width) || 0) * (Number(c.height) || 0);
    if (area > bestArea) {
      best = c;
      bestArea = area;
    }
  }
  return best?.url ? best : null;
}

function bestVideo(versions) {
  if (!Array.isArray(versions) || !versions.length) return null;
  // Prefer item pertama (kualitas tertinggi default Threads) atau resolusi terbesar.
  let best = versions.find((v) => v?.url) || null;
  let bestArea = (Number(best?.width) || 0) * (Number(best?.height) || 0);
  for (const v of versions) {
    if (!v?.url) continue;
    const area = (Number(v.width) || 0) * (Number(v.height) || 0);
    if (area > bestArea) {
      best = v;
      bestArea = area;
    }
  }
  return best;
}

function extractFromPostObject(post, finalUrl) {
  const user = post.user || {};
  const info = post.text_post_app_info || {};
  const caption = post.caption?.text || "";
  const thumbCand = bestCandidate(post.image_versions2?.candidates);
  const thumbnail = thumbCand?.url || "";

  const images = [];
  const videos = [];

  if (Array.isArray(post.carousel_media) && post.carousel_media.length > 0) {
    for (const m of post.carousel_media) {
      const v = bestVideo(m.video_versions);
      if (v) {
        videos.push({
          url: v.url,
          width: Number(v.width) || Number(m.original_width) || null,
          height: Number(v.height) || Number(m.original_height) || null,
        });
      } else {
        const img = bestCandidate(m.image_versions2?.candidates);
        if (img) {
          images.push({
            url: img.url,
            width: Number(img.width) || Number(m.original_width) || null,
            height: Number(img.height) || Number(m.original_height) || null,
          });
        }
      }
    }
  } else {
    const v = bestVideo(post.video_versions);
    if (v) {
      videos.push({
        url: v.url,
        width: Number(v.width) || Number(post.original_width) || null,
        height: Number(v.height) || Number(post.original_height) || null,
      });
    } else if (thumbCand) {
      images.push({
        url: thumbCand.url,
        width: Number(thumbCand.width) || Number(post.original_width) || null,
        height: Number(thumbCand.height) || Number(post.original_height) || null,
      });
    }
  }

  return {
    code: post.code || extractCode(finalUrl),
    username: user.username || "",
    fullName: user.full_name || "",
    avatar: user.profile_pic_url || "",
    caption,
    thumbnail,
    duration: Number(post.video_duration) || null,
    takenAt: Number(post.taken_at) || null,
    likes: post.like_count ?? null,
    replies: info.direct_reply_count ?? null,
    reposts: info.repost_count ?? null,
    quotes: info.quote_count ?? null,
    link: finalUrl.split("?")[0],
    images,
    videos,
  };
}

// Fallback parser persis pola regex pada gist threads.js
function parseFromRawRegex(rawHtml, finalUrl) {
  const unescaped = unescapeJsonFragment(rawHtml);
  const mediaId = rawHtml.match(/"pk"\s*:\s*"(\d+)"/)?.[1];
  const username = unescaped.match(/"username"\s*:\s*"([^"]+)"/)?.[1] || "";

  let mainPostScope = unescaped;
  if (mediaId) {
    const pkIdx = unescaped.indexOf(`"pk":"${mediaId}"`);
    if (pkIdx !== -1) {
      const repliesIdx = unescaped.indexOf('"direct_replies"', pkIdx);
      const threadItemsIdx = unescaped.indexOf('"thread_items"', pkIdx);
      const endIdx = Math.min(
        repliesIdx !== -1 ? repliesIdx : Infinity,
        threadItemsIdx !== -1 ? threadItemsIdx : Infinity
      );
      mainPostScope =
        endIdx !== Infinity
          ? unescaped.slice(pkIdx, endIdx)
          : unescaped.slice(pkIdx, pkIdx + 50_000);
    }
  }

  const caption =
    mainPostScope.match(/"caption"\s*:\s*\{\s*"text"\s*:\s*"([^"]{1,2000})"/)?.[1] || "";
  const thumbnail =
    mainPostScope.match(
      /"image_versions2"[\s\S]+?"candidates"\s*:\s*\[\s*\{"url"\s*:\s*"([^"]+)"/
    )?.[1] || "";
  const takenAt = Number(mainPostScope.match(/"taken_at"\s*:\s*(\d+)/)?.[1]) || null;
  const mediaType = parseInt(mainPostScope.match(/"media_type"\s*:\s*(\d+)/)?.[1] || "0", 10);

  const images = [];
  const videos = [];

  const cmStart = mainPostScope.indexOf('"carousel_media":[{');
  if (cmStart !== -1) {
    const bracketOpen = mainPostScope.indexOf("[", cmStart);
    if (bracketOpen !== -1) {
      let depth = 0;
      let end = -1;
      for (let i = bracketOpen; i < mainPostScope.length; i += 1) {
        if (mainPostScope[i] === "[") depth += 1;
        else if (mainPostScope[i] === "]") {
          depth -= 1;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      if (end !== -1) {
        try {
          const list = JSON.parse(mainPostScope.slice(bracketOpen, end + 1));
          for (const m of list) {
            if (m.media_type === 2 && m.video_versions?.length) {
              videos.push({ url: m.video_versions[0].url, width: m.video_versions[0].width || null, height: m.video_versions[0].height || null });
            } else if (m.media_type === 1 && m.image_versions2?.candidates?.length) {
              images.push({ url: m.image_versions2.candidates[0].url, width: m.image_versions2.candidates[0].width || null, height: m.image_versions2.candidates[0].height || null });
            }
          }
        } catch {
          /* abaikan */
        }
      }
    }
  } else if (mediaType === 2) {
    const vb = mainPostScope.match(/"video_versions"\s*:\s*(\[[\s\S]+?\])\s*,\s*"/);
    if (vb) {
      try {
        const list = JSON.parse(vb[1]);
        if (list[0]?.url) {
          videos.push({ url: list[0].url, width: list[0].width || null, height: list[0].height || null });
        }
      } catch {
        /* abaikan */
      }
    }
  } else if (mediaType === 1 && thumbnail) {
    images.push({ url: thumbnail, width: null, height: null });
  }

  const statInt = (re) => {
    const m = rawHtml.match(re);
    return m ? parseInt(m[1], 10) : null;
  };

  return {
    code: extractCode(finalUrl),
    username,
    fullName: "",
    avatar: "",
    caption,
    thumbnail,
    duration: null,
    takenAt,
    likes: statInt(/"like_count"\s*:\s*(\d+)/),
    replies: statInt(/"direct_reply_count"\s*:\s*(\d+)/),
    reposts: statInt(/"repost_count"\s*:\s*(\d+)/),
    quotes: statInt(/"quote_count"\s*:\s*(\d+)/),
    link: finalUrl.split("?")[0],
    images,
    videos,
  };
}

export async function fetchPost(inputUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  timer.unref?.();

  try {
    const response = await fetch(inputUrl, {
      headers: {
        "User-Agent": BOT_UA,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      redirect: "follow",
      signal: controller.signal,
    });

    if (response.status === 404 || response.status === 410) {
      throw new Error(`Post Threads tidak ditemukan (HTTP ${response.status})`);
    }
    if (!response.ok) {
      throw new Error(`Threads membalas HTTP ${response.status}`);
    }

    const rawHtml = await readTextLimited(response, MAX_HTML_BYTES);
    if (!rawHtml) throw new Error("Halaman Threads kosong");

    const finalUrl = response.url || inputUrl;
    const targetCode = extractCode(finalUrl) || extractCode(inputUrl);

    const postObj = parseFromStructuredJson(rawHtml, targetCode);
    const data = postObj
      ? extractFromPostObject(postObj, finalUrl)
      : parseFromRawRegex(rawHtml, finalUrl);

    if (!data.videos.length && !data.images.length) {
      throw new Error("Media foto atau video tidak tersedia pada post Threads ini");
    }

    return data;
  } finally {
    clearTimeout(timer);
  }
}
