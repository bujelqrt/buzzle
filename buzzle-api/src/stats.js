import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
function wibTimestamp(date = new Date()) {
  return new Date(date.getTime() + WIB_OFFSET_MS)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}

const LOG_FILE = process.env.BUZZLE_LOG_FILE || "/var/log/buzzle/access.log";
const STATS_FILE = path.join(path.dirname(LOG_FILE), "stats.json");
const MAX_DAYS = 90;
const MAX_IPS_PER_DAY = 5000;
const FLUSH_DELAY_MS = 10_000;

const SUSPICIOUS_PATH_RE =
  /(\/\.git|\/\.env|\/wp-|\/xmlrpc|\/phpmyadmin|\/admin|\/cgi-bin|\/actuator|\/vendor\/phpunit|\.php$)/i;

let days = null; // { "YYYY-MM-DD": { web, resolveOk, resolveFail, downloadOk, blocked, platforms, reasons, hoursOk, hoursBlocked, ips } }
let dirty = false;
let flushTimer = null;
let lastWebSyncSize = -1;

function emptyDay() {
  return {
    web: 0,
    resolveOk: 0,
    resolveFail: 0,
    downloadOk: 0,
    blocked: 0,
    platforms: {},
    reasons: {},
    hoursOk: Array(24).fill(0),
    hoursBlocked: Array(24).fill(0),
    ips: [],
  };
}

function ipShortHash(ip) {
  if (!ip || ip === "-" || ip === "127.0.0.1" || ip === "::1") return "";
  return crypto.createHash("sha256").update(String(ip)).digest("base64url").slice(0, 10);
}

function addUniqueIp(day, ip) {
  const h = ipShortHash(ip);
  if (!h) return;
  if (day.ips.length < MAX_IPS_PER_DAY && !day.ips.includes(h)) {
    day.ips.push(h);
  }
}

function getDay(dateKey) {
  if (!days[dateKey]) {
    days[dateKey] = emptyDay();
    pruneOldDays();
  }
  const d = days[dateKey];
  if (!Array.isArray(d.hoursOk) || d.hoursOk.length !== 24) d.hoursOk = Array(24).fill(0);
  if (!Array.isArray(d.hoursBlocked) || d.hoursBlocked.length !== 24) d.hoursBlocked = Array(24).fill(0);
  if (!Array.isArray(d.ips)) d.ips = [];
  if (!d.platforms || typeof d.platforms !== "object") d.platforms = {};
  if (!d.reasons || typeof d.reasons !== "object") d.reasons = {};
  return d;
}

function pruneOldDays() {
  const keys = Object.keys(days).sort();
  while (keys.length > MAX_DAYS) {
    const oldest = keys.shift();
    delete days[oldest];
  }
}

function scheduleFlush() {
  dirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushNow();
  }, FLUSH_DELAY_MS);
  flushTimer.unref?.();
}

export function flushNow() {
  if (!dirty || !days) return;
  dirty = false;
  try {
    fs.mkdirSync(path.dirname(STATS_FILE), { recursive: true });
    const tmp = `${STATS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(days), "utf8");
    fs.renameSync(tmp, STATS_FILE);
  } catch {
    /* abaikan error tulis non-fatal */
  }
}

function ingestAccessLogAll() {
  if (!fs.existsSync(LOG_FILE)) return;
  try {
    const stat = fs.statSync(LOG_FILE);
    lastWebSyncSize = stat.size;
    const text = fs.readFileSync(LOG_FILE, "utf8");
    for (const raw of text.split(/\r?\n/)) {
      if (!raw) continue;
      const apiMatch = raw.match(
        /^(\d{4}-\d{2}-\d{2})\s+(\d{2}):\d{2}:\d{2}\s+API\s+(\S+)\s+(\S+)\s+(\S+)\s+\d+ms\s+(.*)$/
      );
      if (apiMatch) {
        const [, date, hrStr, event, platform, status, rest] = apiMatch;
        if (event === "health" || event === "ops_auth" || event === "ops_ban") continue;
        const d = getDay(date);
        const hr = Number(hrStr);
        const ipMatch = rest.match(/(?:reason=[^\s·]+\s*·\s*)?([0-9a-fA-F:.]+)/);
        if (ipMatch) addUniqueIp(d, ipMatch[1]);
        if (status === "BLOCKED" || status === "BANNED" || status === "RATE_LIMITED") {
          d.blocked += 1;
          if (hr >= 0 && hr < 24) d.hoursBlocked[hr] += 1;
          const rMatch = rest.match(/reason=([^\s·]+)/);
          const rk = rMatch ? rMatch[1] : status.toLowerCase();
          d.reasons[rk] = (d.reasons[rk] || 0) + 1;
        } else if (event === "resolve") {
          if (status === "OK") {
            d.resolveOk += 1;
            if (hr >= 0 && hr < 24) d.hoursOk[hr] += 1;
            if (platform && platform !== "unknown") {
              d.platforms[platform] = (d.platforms[platform] || 0) + 1;
            }
          } else {
            d.resolveFail += 1;
          }
        } else if (event === "download" && status === "OK") {
          d.downloadOk += 1;
          if (hr >= 0 && hr < 24) d.hoursOk[hr] += 1;
        }
        continue;
      }

      const webMatch = raw.match(
        /^(\d{4}-\d{2}-\d{2})\s+(\d{2}):\d{2}:\d{2}\s+WEB\s+\S+\s+(\S+)\s+([0-9a-fA-F:.]+)/
      );
      if (webMatch) {
        const [, date, hrStr, reqPath, ip] = webMatch;
        if (reqPath === "/icon.svg" || reqPath === "/apple-touch-icon.png" || reqPath === "/robots.txt" || reqPath.startsWith("/ops-")) {
          continue;
        }
        const d = getDay(date);
        const hr = Number(hrStr);
        addUniqueIp(d, ip);
        if (SUSPICIOUS_PATH_RE.test(reqPath)) {
          d.blocked += 1;
          if (hr >= 0 && hr < 24) d.hoursBlocked[hr] += 1;
          d.reasons.web_probe = (d.reasons.web_probe || 0) + 1;
        } else {
          d.web += 1;
          if (hr >= 0 && hr < 24) d.hoursOk[hr] += 1;
        }
      }
    }
    scheduleFlush();
  } catch {
    /* abaikan */
  }
}

// Sinkronkan entri WEB baru dari access.log (ditulis oleh proses buzzle-web) tanpa duplikasi.
function syncNewWebLines() {
  if (!fs.existsSync(LOG_FILE)) return;
  try {
    const stat = fs.statSync(LOG_FILE);
    if (stat.size === lastWebSyncSize) return;
    const start = stat.size > lastWebSyncSize && lastWebSyncSize >= 0 ? lastWebSyncSize : 0;
    const readLen = stat.size - start;
    if (readLen <= 0 || readLen > 2 * 1024 * 1024) {
      lastWebSyncSize = stat.size;
      return;
    }
    const fd = fs.openSync(LOG_FILE, "r");
    let text = "";
    try {
      const buf = Buffer.allocUnsafe(readLen);
      fs.readSync(fd, buf, 0, readLen, start);
      text = buf.toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
    lastWebSyncSize = stat.size;

    let changed = false;
    for (const raw of text.split(/\r?\n/)) {
      const webMatch = raw.match(
        /^(\d{4}-\d{2}-\d{2})\s+(\d{2}):\d{2}:\d{2}\s+WEB\s+\S+\s+(\S+)\s+([0-9a-fA-F:.]+)/
      );
      if (!webMatch) continue;
      const [, date, hrStr, reqPath, ip] = webMatch;
      if (reqPath === "/icon.svg" || reqPath === "/apple-touch-icon.png" || reqPath === "/robots.txt" || reqPath.startsWith("/ops-")) {
        continue;
      }
      const d = getDay(date);
      const hr = Number(hrStr);
      addUniqueIp(d, ip);
      if (SUSPICIOUS_PATH_RE.test(reqPath)) {
        d.blocked += 1;
        if (hr >= 0 && hr < 24) d.hoursBlocked[hr] += 1;
        d.reasons.web_probe = (d.reasons.web_probe || 0) + 1;
      } else {
        d.web += 1;
        if (hr >= 0 && hr < 24) d.hoursOk[hr] += 1;
      }
      changed = true;
    }
    if (changed) scheduleFlush();
  } catch {
    /* abaikan */
  }
}

function ensureInit() {
  if (days !== null) return;
  try {
    if (fs.existsSync(STATS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATS_FILE, "utf8"));
      if (parsed && typeof parsed === "object") {
        days = parsed;
        if (fs.existsSync(LOG_FILE)) {
          lastWebSyncSize = fs.statSync(LOG_FILE).size;
        }
        return;
      }
    }
  } catch {
    /* bangun ulang dari access.log */
  }
  days = {};
  ingestAccessLogAll();
}

export function recordApiStat({ event, platform, status, ip, reason }) {
  ensureInit();
  if (event === "health" || event === "ops_auth" || event === "ops_ban") return;
  const stamp = wibTimestamp();
  const date = stamp.slice(0, 10);
  const hr = Number(stamp.slice(11, 13));
  const d = getDay(date);

  addUniqueIp(d, ip);
  if (status === "BLOCKED" || status === "BANNED" || status === "RATE_LIMITED") {
    d.blocked += 1;
    if (hr >= 0 && hr < 24) d.hoursBlocked[hr] += 1;
    const rk = reason || status.toLowerCase();
    d.reasons[rk] = (d.reasons[rk] || 0) + 1;
    scheduleFlush();
    return;
  }
  if (event === "resolve") {
    if (status === "OK") {
      d.resolveOk += 1;
      if (hr >= 0 && hr < 24) d.hoursOk[hr] += 1;
      if (platform && platform !== "unknown") {
        d.platforms[platform] = (d.platforms[platform] || 0) + 1;
      }
    } else {
      d.resolveFail += 1;
    }
    scheduleFlush();
    return;
  }
  if (event === "download" && status === "OK") {
    d.downloadOk += 1;
    if (hr >= 0 && hr < 24) d.hoursOk[hr] += 1;
    scheduleFlush();
  }
}

function dateKeysBack(count) {
  const keys = [];
  const nowWib = Date.now() + 7 * 60 * 60 * 1000;
  for (let i = count - 1; i >= 0; i -= 1) {
    const key = new Date(nowWib - i * 86400_000).toISOString().slice(0, 10);
    keys.push(key);
  }
  return keys;
}

export function getTrafficStats(range = "1d") {
  ensureInit();
  syncNewWebLines();

  const normalized = range === "30d" ? "30d" : range === "7d" ? "7d" : "1d";
  const span = normalized === "30d" ? 30 : normalized === "7d" ? 7 : 1;
  const keys = dateKeysBack(span);

  let web = 0;
  let resolveOk = 0;
  let resolveFail = 0;
  let downloadOk = 0;
  let blocked = 0;
  const uniqueSet = new Set();
  const platformTotals = new Map();
  const reasonTotals = new Map();

  for (const key of keys) {
    const d = days[key];
    if (!d) continue;
    web += d.web || 0;
    resolveOk += d.resolveOk || 0;
    resolveFail += d.resolveFail || 0;
    downloadOk += d.downloadOk || 0;
    blocked += d.blocked || 0;
    for (const iph of d.ips || []) uniqueSet.add(iph);
    for (const [p, c] of Object.entries(d.platforms || {})) {
      platformTotals.set(p, (platformTotals.get(p) || 0) + c);
    }
    for (const [r, c] of Object.entries(d.reasons || {})) {
      reasonTotals.set(r, (reasonTotals.get(r) || 0) + c);
    }
  }

  let series;
  if (normalized === "1d") {
    const d = days[keys[0]] || emptyDay();
    series = Array.from({ length: 24 }, (_, hr) => ({
      label: `${String(hr).padStart(2, "0")}:00`,
      short: String(hr).padStart(2, "0"),
      ok: d.hoursOk?.[hr] || 0,
      blocked: d.hoursBlocked?.[hr] || 0,
    }));
  } else {
    series = keys.map((key) => {
      const d = days[key];
      const ok = d ? (d.web || 0) + (d.resolveOk || 0) + (d.downloadOk || 0) : 0;
      const blk = d ? d.blocked || 0 : 0;
      return {
        label: key,
        short: key.slice(5),
        ok,
        blocked: blk,
      };
    });
  }

  const totalResolve = resolveOk || 0;
  const topPlatforms = Array.from(platformTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([id, count]) => ({
      id,
      count,
      pct: totalResolve > 0 ? Math.round((count / totalResolve) * 100) : 0,
    }));

  const topReasons = Array.from(reasonTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([reason, count]) => ({ reason, count }));

  return {
    range: normalized,
    fromDate: keys[0],
    toDate: keys[keys.length - 1],
    web,
    resolveOk,
    resolveFail,
    downloadOk,
    blocked,
    uniqueVisitors: uniqueSet.size,
    totalRequests: web + resolveOk + resolveFail + downloadOk + blocked,
    series,
    topPlatforms,
    topReasons,
  };
}
