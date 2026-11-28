const HOME_URL = "https://www.mediafire.com/";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const PAGE_TIMEOUT_MS = 20_000;
const MAX_HTML_BYTES = 4 * 1024 * 1024;
const MAX_ATTEMPTS = 3;

const INVALID_SIGNS = [
  "invalid or deleted file",
  "the key you provided was invalid",
  "sorry, that file doesn’t exist",
  "sorry, that file doesn't exist",
  "file is no longer available",
];

const DIRECT_URL_RE = /https:\/\/download\d*\.mediafire\.com\/[^\s"'<>]+/i;

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function cleanText(str) {
  return decodeHtmlEntities(String(str || "")).replace(/\s+/g, " ").trim();
}

export function parseSizeToBytes(raw) {
  const m = String(raw || "")
    .trim()
    .match(/(\d+(?:[.,]\d+)?)\s*(B|KB|MB|GB|TB)/i);
  if (!m) return null;
  const num = Number(m[1].replace(",", "."));
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = m[2].toUpperCase();
  const mult = {
    B: 1,
    KB: 1024,
    MB: 1024 ** 2,
    GB: 1024 ** 3,
    TB: 1024 ** 4,
  }[unit];
  return mult ? Math.round(num * mult) : null;
}

function extractFileId(sourceUrl, html) {
  const fromUrl = String(sourceUrl || "").match(
    /mediafire\.com\/(?:file|download|file_premium)\/([a-z0-9]+)/i
  );
  if (fromUrl) return fromUrl[1];
  const qkey = html.match(/[?&]qkey=([a-z0-9]+)/i);
  if (qkey) return qkey[1];
  const dkey = html.match(/[?&]dkey=([a-z0-9]+)/i);
  if (dkey) return dkey[1];
  return null;
}

function extractFileType(filetypeRaw, fileName) {
  if (filetypeRaw) return filetypeRaw;
  const ext =
    fileName && fileName.includes(".") ? fileName.split(".").pop().toUpperCase() : "";
  return ext ? `File (${ext})` : null;
}

function collectCookies(response, prevCookie = "") {
  const map = new Map();
  for (const part of String(prevCookie || "").split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq > 0) map.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
  }
  const setCookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [];
  for (const raw of setCookies) {
    const pair = String(raw || "").split(";")[0].trim();
    const eq = pair.indexOf("=");
    if (eq > 0) map.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function readTextLimited(response, maxBytes) {
  if (!response.body) return "";
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      try {
        await response.body.cancel();
      } catch {
        /* abaikan */
      }
      break;
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, Math.min(total, maxBytes)).toString("utf8");
}

async function fetchPageHtml(url, cookie) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
  timer.unref?.();

  try {
    const headers = {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      Referer: HOME_URL,
    };
    if (cookie) headers.Cookie = cookie;

    const response = await fetch(url, {
      headers,
      redirect: "follow",
      signal: controller.signal,
    });

    if (response.status === 404 || response.status === 410) {
      throw new Error(`Halaman tidak ditemukan (HTTP ${response.status})`);
    }
    if (response.status !== 200) {
      throw new Error(`Server MediaFire merespons HTTP ${response.status}`);
    }

    const html = await readTextLimited(response, MAX_HTML_BYTES);
    if (!html) {
      throw new Error("Data kosong: server mengembalikan halaman tanpa isi");
    }

    return {
      html,
      finalUrl: response.url || url,
      cookies: collectCookies(response, cookie),
    };
  } finally {
    clearTimeout(timer);
  }
}

function extractMeta(html, prop) {
  const re1 = new RegExp(
    `<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`,
    "i"
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`,
    "i"
  );
  const m = re1.exec(html) || re2.exec(html);
  return m ? cleanText(m[1]) : "";
}

function extractDownloadButton(html) {
  const tagMatch = html.match(/<a\b[^>]*\bid=["']downloadButton["'][^>]*>([\s\S]*?)<\/a>/i);
  if (!tagMatch) return { href: "", text: "" };
  const fullTag = tagMatch[0];
  const hrefMatch = fullTag.match(/\bhref=["']([^"']+)["']/i);
  const href = hrefMatch ? decodeHtmlEntities(hrefMatch[1]).trim() : "";
  const text = stripTags(tagMatch[1]);
  return { href, text };
}

function parseFilePage(html, sourceUrl) {
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const bodyText = stripTags(bodyMatch ? bodyMatch[1] : html).toLowerCase();

  if (INVALID_SIGNS.some((sign) => bodyText.includes(sign))) {
    throw new Error("File tidak tersedia / sudah dihapus dari MediaFire");
  }

  // Deteksi .dl-info ... .filename
  const filenameMatch = html.match(
    /<div\b[^>]*class=["'][^"']*\bfilename\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
  );
  const variantPage = !filenameMatch;

  let fileName = filenameMatch ? stripTags(filenameMatch[1]) : "";
  if (!fileName) fileName = extractMeta(html, "og:title");
  if (!fileName) {
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch) fileName = stripTags(titleMatch[1]);
  }
  if (/^mediafire$/i.test(fileName)) fileName = "";

  const filetypeMatch = html.match(
    /<div\b[^>]*class=["'][^"']*\bfiletype\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
  );
  const filetypeRaw = filetypeMatch ? stripTags(filetypeMatch[1]) : "";

  let fileSize = null;
  let uploadedAt = null;
  const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
  for (const m of html.matchAll(liRe)) {
    const liHtml = m[1];
    const liText = stripTags(liHtml);
    if (!fileSize && /file size/i.test(liText)) {
      const span = liHtml.match(/<span[^>]*>([\s\S]*?)<\/span>/i);
      fileSize = span ? stripTags(span[1]) : liText.replace(/file size:?/i, "").trim();
    }
    if (!uploadedAt && /uploaded/i.test(liText)) {
      const span = liHtml.match(/<span[^>]*>([\s\S]*?)<\/span>/i);
      uploadedAt = span ? stripTags(span[1]) : liText.replace(/uploaded:?/i, "").trim();
    }
  }

  const btn = extractDownloadButton(html);
  if (!fileSize && btn.text) {
    const m = btn.text.match(/\(([^)]+)\)/);
    if (m) fileSize = cleanText(m[1]);
  }

  let downloadUrl = btn.href;
  if (!downloadUrl || !/^https?:\/\//i.test(downloadUrl)) {
    const m = html.match(DIRECT_URL_RE);
    if (m) downloadUrl = decodeHtmlEntities(m[0]);
  }
  if (downloadUrl && !DIRECT_URL_RE.test(downloadUrl)) {
    const m = html.match(DIRECT_URL_RE);
    if (m) downloadUrl = decodeHtmlEntities(m[0]);
  }

  const fileId = extractFileId(sourceUrl, html);

  // Lengkapi ekstensi fileName jika hilang pada halaman varian.
  if (fileName && !/\./.test(fileName) && downloadUrl) {
    try {
      const base = decodeURIComponent(downloadUrl.split("?")[0].split("/").pop() || "");
      const extMatch = base.match(/\.([a-zA-Z0-9]{1,8})$/);
      if (extMatch) fileName += "." + extMatch[1].toLowerCase();
    } catch {
      /* abaikan */
    }
  }

  // Jika fileName masih kosong, ambil dari basename downloadUrl.
  if (!fileName && downloadUrl) {
    try {
      fileName = decodeURIComponent(downloadUrl.split("?")[0].split("/").pop() || "").trim();
    } catch {
      /* abaikan */
    }
  }

  const fileType = extractFileType(filetypeRaw, fileName);

  if (!fileName && !downloadUrl) {
    throw new Error("Data kosong: tidak menemukan nama file maupun tautan unduhan");
  }

  return {
    fileName: fileName || null,
    fileSize: fileSize || null,
    sizeBytes: parseSizeToBytes(fileSize),
    fileType: fileType || null,
    fileId: fileId || null,
    uploadedAt: uploadedAt || null,
    downloadUrl: downloadUrl || null,
    variantPage,
  };
}

export async function fetchFile(url) {
  let info = null;
  let cookie = "";
  let finalUrl = url;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const page = await fetchPageHtml(url, cookie);
    cookie = page.cookies || cookie;
    finalUrl = page.finalUrl || url;
    info = parseFilePage(page.html, finalUrl);
    if (!info.variantPage) break;
    if (attempt < MAX_ATTEMPTS) {
      await new Promise((r) => setTimeout(r, 800));
    }
  }

  if (!info || !info.downloadUrl) {
    throw new Error("Tautan unduhan MediaFire tidak tersedia");
  }

  return {
    ...info,
    referer: finalUrl || HOME_URL,
    cookie,
  };
}
