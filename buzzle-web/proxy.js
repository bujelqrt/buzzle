import fs from "node:fs";
import { NextResponse } from "next/server";

// Next.js 16 mengganti nama file `middleware.js` menjadi `proxy.js`
// (middleware masih jalan tapi deprecated).
const LOG_FILE = process.env.BUZZLE_LOG_FILE || "/var/log/buzzle/access.log";
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const GEO_TTL_MS = 60 * 60 * 1000;
const GEO_CACHE_MAX = 5000;
const geoCache = new Map();

function wibTimestamp(date = new Date()) {
  return new Date(date.getTime() + WIB_OFFSET_MS)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}

function cleanField(value, fallback = "-") {
  const s = String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .trim();
  return s || fallback;
}

function writeLog(line) {
  console.log(line);
  fs.appendFile(LOG_FILE, `${line}\n`, () => {});
}

function clientIp(request) {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    // Caddy menambahkan IP peer asli sebagai entri terakhir; entri sebelumnya
    // bisa dikirim sendiri oleh klien, jadi jangan dipakai.
    const parts = forwarded
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

function isPrivateIp(ip) {
  const value = ip.replace(/^::ffff:/i, "");
  return (
    value === "unknown" ||
    value === "::1" ||
    /^127\./.test(value) ||
    /^10\./.test(value) ||
    /^192\.168\./.test(value) ||
    /^169\.254\./.test(value) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(value) ||
    /^f[cd][0-9a-f]{2}:/i.test(value)
  );
}

async function geoLookup(ip) {
  const cached = geoCache.get(ip);
  if (cached && Date.now() - cached.at < GEO_TTL_MS) return cached.data;

  const token = process.env.IPINFO_TOKEN;
  const url = `https://ipinfo.io/${encodeURIComponent(ip)}/json${token ? `?token=${encodeURIComponent(token)}` : ""}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error(`ipinfo ${response.status}`);
  const info = await response.json();

  const geo = {
    isp: info.org || "-",
    region: [info.city, info.region, info.country].filter(Boolean).join(", ") || "-",
  };

  if (geoCache.size >= GEO_CACHE_MAX) {
    geoCache.delete(geoCache.keys().next().value);
  }
  geoCache.set(ip, { at: Date.now(), data: geo });
  return geo;
}

const IGNORE_LOG_RE =
  /^(\/icon\.svg|\/apple-touch-icon(?:-precomposed)?\.png|\/favicon\.ico|\/robots\.txt|\/sitemap\.xml|\/ops-buzzle(?:\/|$))/i;

export function proxy(request, event) {
  const rawPath = request.nextUrl.pathname || "/";
  if (IGNORE_LOG_RE.test(rawPath)) {
    return NextResponse.next();
  }
  const ip = cleanField(clientIp(request));
  const ua = cleanField(request.headers.get("user-agent"));
  const method = cleanField(request.method, "GET").padEnd(4);
  const path = cleanField(rawPath, "/").padEnd(14);
  const stamp = wibTimestamp();

  const formatLine = (geo) =>
    `${stamp}  WEB  ${method} ${path} ${ip} · ${cleanField(geo.region)} · ${cleanField(geo.isp)} · ${ua}`;

  // IP lokal tidak perlu tanya ipinfo.
  if (isPrivateIp(ip)) {
    writeLog(formatLine({ isp: "-", region: "-" }));
    return NextResponse.next();
  }

  // Jangan menahan respons halaman menunggu ipinfo: catat setelah hasilnya ada.
  const task = geoLookup(ip)
    .catch(() => ({ isp: "-", region: "-" }))
    .then((geo) => writeLog(formatLine(geo)));

  if (event?.waitUntil) event.waitUntil(task);
  else void task;

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|og-image\\.).*)"],
};
