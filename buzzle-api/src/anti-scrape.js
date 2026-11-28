import crypto from "node:crypto";
import { config } from "./config.js";
import { AppError } from "./errors.js";

// ============================================================================
// Logika Trio Anti-Scrape:
//   1) Honeypot (/api/feed) -> auto-ban IP 6 jam
//   2) Guard Fetch/Headless + IP/UA-bound session token + min dwell time
//   3) Tight rate/cooldown + strike escalation (3 pelanggaran -> auto-ban 1 jam)
// ============================================================================

const HONEYPOT_BAN_MS = 6 * 60 * 60 * 1000;
const STRIKE_BAN_MS = 60 * 60 * 1000;
const STRIKE_WINDOW_MS = 10 * 60 * 1000;
const STRIKE_THRESHOLD = 3;
const MAX_BANNED_IPS = 5000;

const SESSION_TTL_MS = 5 * 60 * 1000;
const MIN_DWELL_MS = 600; // Bot/headless langsung tembak < 600ms setelah buka halaman
const RESOLVE_COOLDOWN_MS = 2500; // Minimal jeda 2.5 detik antar /api/resolve per IP

const BOT_UA_RE =
  /headlesschrome|playwright|puppeteer|selenium|phantomjs|webdriver|curl\/|wget\/|python-requests|python-urllib|httpx|aiohttp|axios\/|go-http-client|node-fetch|undici|scrapy|httpie|libwww-perl|java\/|okhttp|postmanruntime|insomnia/i;

const bannedIps = new Map(); // ip -> { until, reason }
const strikes = new Map(); // ip -> { count, resetAt }
const lastResolveAt = new Map(); // ip -> timestamp
const usedNonces = new Map(); // nonce -> exp

let sweeper = null;
function ensureSweeper() {
  if (sweeper) return;
  sweeper = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of bannedIps) if (v.until <= now) bannedIps.delete(k);
    for (const [k, v] of strikes) if (v.resetAt <= now) strikes.delete(k);
    for (const [k, v] of lastResolveAt) if (now - v > 60_000) lastResolveAt.delete(k);
    for (const [k, v] of usedNonces) if (v <= now) usedNonces.delete(k);
  }, 60_000);
  sweeper.unref();
}

export function clientIp(req) {
  return String(req.ip || "").replace(/^::ffff:/i, "");
}

function uaHash(ua) {
  return crypto
    .createHash("sha256")
    .update(String(ua || "").trim())
    .digest("base64url")
    .slice(0, 16);
}

function signPayload(data) {
  return crypto
    .createHmac("sha256", config.tokenSecret)
    .update(`sess:${data}`)
    .digest("base64url");
}

export function isBanned(ip) {
  if (!ip) return null;
  const entry = bannedIps.get(ip);
  if (!entry) return null;
  if (entry.until <= Date.now()) {
    bannedIps.delete(ip);
    return null;
  }
  return entry;
}

export function banIp(ip, durationMs = HONEYPOT_BAN_MS, reason = "honeypot") {
  if (!ip) return;
  ensureSweeper();
  if (bannedIps.has(ip)) bannedIps.delete(ip);
  bannedIps.set(ip, { until: Date.now() + durationMs, reason });
  while (bannedIps.size > MAX_BANNED_IPS) {
    bannedIps.delete(bannedIps.keys().next().value);
  }
}

export function recordStrike(ip, reason = "suspicious") {
  if (!ip) return false;
  ensureSweeper();
  const now = Date.now();
  const cur = strikes.get(ip);
  if (!cur || cur.resetAt <= now) {
    strikes.set(ip, { count: 1, resetAt: now + STRIKE_WINDOW_MS });
    return false;
  }
  cur.count += 1;
  if (cur.count >= STRIKE_THRESHOLD) {
    strikes.delete(ip);
    banIp(ip, STRIKE_BAN_MS, `strikes:${reason}`);
    return true;
  }
  return false;
}

export function assertNotBanned(ip) {
  if (isBanned(ip)) {
    throw new AppError("BLOCKED");
  }
}

export function assertBrowserRequest(req, { requireCors = false, requireOrigin = true } = {}) {
  const ip = clientIp(req);
  assertNotBanned(ip);

  const ua = String(req.get("user-agent") || "").trim();
  if (!ua || ua.length < 20 || BOT_UA_RE.test(ua)) {
    recordStrike(ip, "bot_ua");
    throw new AppError("BLOCKED");
  }

  // Browser asli selalu mengirim Accept-Language.
  const acceptLang = String(req.get("accept-language") || "").trim();
  if (!acceptLang) {
    recordStrike(ip, "no_accept_lang");
    throw new AppError("BLOCKED");
  }

  // Cek Origin / Referer harus same-origin (buzzle.dpdns.org).
  if (requireOrigin && config.allowedOrigins.size > 0) {
    const origin = req.get("origin");
    const referer = req.get("referer");
    let ok = false;
    if (origin && config.allowedOrigins.has(origin.toLowerCase())) {
      ok = true;
    } else if (referer) {
      try {
        if (config.allowedOrigins.has(new URL(referer).origin.toLowerCase())) ok = true;
      } catch {
        /* tidak valid */
      }
    }
    if (!ok) {
      recordStrike(ip, "bad_origin");
      throw new AppError("BLOCKED");
    }
  }

  // Cek Sec-Fetch-* header bila ada (browser modern selalu mengirimkannya;
  // request fetch lintas-situs atau headless misconfigured langsung tertolak).
  const secSite = String(req.get("sec-fetch-site") || "").toLowerCase();
  const secMode = String(req.get("sec-fetch-mode") || "").toLowerCase();
  if (secSite && secSite !== "same-origin") {
    recordStrike(ip, "cross_site");
    throw new AppError("BLOCKED");
  }
  if (requireCors && secMode && secMode !== "cors") {
    recordStrike(ip, "bad_mode");
    throw new AppError("BLOCKED");
  }
}

export function issueSessionToken(req) {
  ensureSweeper();
  const ip = clientIp(req);
  assertBrowserRequest(req, { requireCors: true, requireOrigin: true });

  const iat = Date.now();
  const nonce = crypto.randomBytes(12).toString("base64url");
  const uah = uaHash(req.get("user-agent"));
  const payload = `${nonce}.${iat}.${uah}.${ip}`;
  const sig = signPayload(payload);
  return {
    token: `${nonce}.${iat}.${sig}`,
    minDwellMs: MIN_DWELL_MS,
    ttlMs: SESSION_TTL_MS,
  };
}

export function verifySessionToken(req) {
  ensureSweeper();
  const ip = clientIp(req);
  const raw = String(req.get("x-buzzle-session") || "").trim();
  if (!raw || raw.length > 200) {
    recordStrike(ip, "missing_session");
    throw new AppError("BLOCKED");
  }

  const parts = raw.split(".");
  if (parts.length !== 3) {
    recordStrike(ip, "bad_session_fmt");
    throw new AppError("BLOCKED");
  }
  const [nonce, iatStr, sig] = parts;
  const iat = Number(iatStr);
  if (!nonce || !Number.isSafeInteger(iat)) {
    recordStrike(ip, "bad_session_iat");
    throw new AppError("BLOCKED");
  }

  const now = Date.now();
  if (now - iat > SESSION_TTL_MS || iat > now + 5_000) {
    throw new AppError("BLOCKED");
  }

  const uah = uaHash(req.get("user-agent"));
  const expected = signPayload(`${nonce}.${iat}.${uah}.${ip}`);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    recordStrike(ip, "bad_session_sig");
    throw new AppError("BLOCKED");
  }

  // Headless/bot yang langsung menembak < 600ms setelah buka halaman ditolak.
  if (now - iat < MIN_DWELL_MS) {
    recordStrike(ip, "too_fast");
    throw new AppError("RATE_LIMITED");
  }

  // Single-use nonce: mencegah replay token yang sama oleh scraper.
  if (usedNonces.has(nonce)) {
    recordStrike(ip, "replay_session");
    throw new AppError("BLOCKED");
  }
  usedNonces.set(nonce, iat + SESSION_TTL_MS);

  // Cooldown antar resolve per IP untuk meredam burst fetch/headless.
  const prev = lastResolveAt.get(ip) || 0;
  if (now - prev < RESOLVE_COOLDOWN_MS) {
    throw new AppError("RATE_LIMITED");
  }
  lastResolveAt.set(ip, now);
}
