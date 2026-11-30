import fs from "node:fs";
import { recordApiStat } from "./stats.js";

const LOG_FILE = process.env.BUZZLE_LOG_FILE || "/var/log/buzzle/access.log";
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const GEO_TTL_MS = 60 * 60 * 1000;
const GEO_CACHE_MAX = 5000;
const geoCache = new Map();

export function wibTimestamp(date = new Date()) {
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

function isPrivateIp(ip) {
  const value = String(ip || "").replace(/^::ffff:/i, "");
  return (
    !value ||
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
  if (isPrivateIp(ip)) return { region: "-", isp: "-" };
  const cached = geoCache.get(ip);
  if (cached && Date.now() - cached.at < GEO_TTL_MS) return cached.data;

  try {
    const token = process.env.IPINFO_TOKEN;
    const url = `https://ipinfo.io/${encodeURIComponent(ip)}/json${token ? `?token=${encodeURIComponent(token)}` : ""}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return { region: "-", isp: "-" };
    const info = await res.json();
    const data = {
      region: [info.city, info.region, info.country].filter(Boolean).join(", ") || "-",
      isp: info.org || "-",
    };
    if (geoCache.size >= GEO_CACHE_MAX) {
      geoCache.delete(geoCache.keys().next().value);
    }
    geoCache.set(ip, { at: Date.now(), data });
    return data;
  } catch {
    return { region: "-", isp: "-" };
  }
}

function writeLine(line) {
  console.log(line);
  fs.appendFile(LOG_FILE, `${line}\n`, () => {});
}

export function logApiEvent({ event, platform = "unknown", status = "OK", ms = 0, ip = "-", ua = "-", reason = null }) {
  const stamp = wibTimestamp();
  const safeIp = cleanField(ip);
  const safeUa = cleanField(ua);
  recordApiStat({ event, platform, status, ip: safeIp, reason });
  const safeEvent = cleanField(event, "api").padEnd(9);
  const safePlatform = cleanField(platform, "unknown").padEnd(11);
  const safeStatus = cleanField(status, "OK").padEnd(7);
  const safeMs = `${Math.max(0, Math.round(Number(ms) || 0))}ms`.padEnd(7);
  const reasonPart = reason ? `reason=${cleanField(reason)} · ` : "";

  const emit = (geo) => {
    const meta = `${reasonPart}${safeIp} · ${cleanField(geo.region)} · ${cleanField(geo.isp)} · ${safeUa}`;
    writeLine(`${stamp}  API  ${safeEvent} ${safePlatform} ${safeStatus} ${safeMs} ${meta}`);
  };

  if (isPrivateIp(safeIp)) {
    emit({ region: "-", isp: "-" });
    return;
  }
  const cached = geoCache.get(safeIp);
  if (cached && Date.now() - cached.at < GEO_TTL_MS) {
    emit(cached.data);
    return;
  }
  // Jangan menahan respons API: lookup GeoIP di latar belakang lalu tulis log.
  void geoLookup(safeIp).then(emit);
}
