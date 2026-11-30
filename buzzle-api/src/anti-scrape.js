import crypto from "node:crypto";
import { config } from "./config.js";
import { AppError } from "./errors.js";

// ============================================================================
// Logika Multi-Lapis Anti-Scrape:
//   1) Honeypot (/api/feed) -> auto-ban IP 6 jam
//   2) Strict Browser & Fetch Metadata + HttpOnly SameSite=Strict cookie + IP/UA session
//   3) Dynamic SHA-256 Proof-of-Work terikat session + URL (X-Buzzle-Proof)
//   4) Cloudflare Turnstile server-side siteverify (X-Turnstile-Token)
//   5) Cooldown + strike escalation (3 pelanggaran -> auto-ban 1 jam)
// ============================================================================

const HONEYPOT_BAN_MS = 6 * 60 * 60 * 1000;
const STRIKE_BAN_MS = 60 * 60 * 1000;
const STRIKE_WINDOW_MS = 10 * 60 * 1000;
const STRIKE_THRESHOLD = 3;
const MAX_BANNED_IPS = 5000;

const SESSION_TTL_MS = 5 * 60 * 1000;
const TURNSTILE_REPLAY_TTL_MS = 6 * 60 * 1000;
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TURNSTILE_TIMEOUT_MS = 6000;
const SESSION_COOKIE_NAME = "bz_sid";
const MIN_DWELL_MS = 600; // Bot/headless langsung tembak < 600ms setelah buka halaman
const RESOLVE_COOLDOWN_MS = 2500; // Minimal jeda 2.5 detik antar /api/resolve per IP

const BOT_UA_RE =
  /headlesschrome|playwright|puppeteer|selenium|phantomjs|webdriver|curl\/|wget\/|python-requests|python-urllib|httpx|aiohttp|axios\/|go-http-client|node-fetch|undici|scrapy|httpie|libwww-perl|java\/|okhttp|postmanruntime|insomnia/i;
const POW_NONCE_RE = /^[0-9a-zA-Z_-]{1,32}$/;

const bannedIps = new Map(); // ip -> { until, reason }
const strikes = new Map(); // ip -> { count, resetAt }
const lastResolveAt = new Map(); // ip -> timestamp
const usedNonces = new Map(); // nonce -> exp
const usedTurnstileTokens = new Map(); // tokenHash -> exp

let sweeper = null;
function ensureSweeper() {
  if (sweeper) return;
  sweeper = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of bannedIps) if (v.until <= now) bannedIps.delete(k);
    for (const [k, v] of strikes) if (v.resetAt <= now) strikes.delete(k);
    for (const [k, v] of lastResolveAt) if (now - v > 60_000) lastResolveAt.delete(k);
    for (const [k, v] of usedNonces) if (v <= now) usedNonces.delete(k);
    for (const [k, v] of usedTurnstileTokens) if (v <= now) usedTurnstileTokens.delete(k);
  }, 60_000);
  sweeper.unref();
}

export function clientIp(req) {
  return String(req.ip || "").replace(/^::ffff:/i, "");
}

export function uaHash(ua) {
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

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ""));
  const bufB = Buffer.from(String(b || ""));
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function getCookie(req, name) {
  const header = String(req.get("cookie") || "");
  if (!header) return "";
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 1) continue;
    if (part.slice(0, eq).trim() === name) {
      return part.slice(eq + 1).trim();
    }
  }
  return "";
}

function isHttpsRequest(req) {
  return Boolean(req.secure || String(req.get("x-forwarded-proto") || "").toLowerCase() === "https");
}

function hasLeadingZeroBits(buf, bits) {
  const fullBytes = Math.floor(bits / 8);
  const remBits = bits % 8;
  for (let i = 0; i < fullBytes; i += 1) {
    if (buf[i] !== 0) return false;
  }
  if (remBits > 0) {
    const mask = 0xff << (8 - remBits);
    if ((buf[fullBytes] & mask) !== 0) return false;
  }
  return true;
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

export function unbanIp(ip) {
  const clean = String(ip || "").trim().replace(/^::ffff:/i, "");
  if (!clean) return false;
  strikes.delete(clean);
  return bannedIps.delete(clean);
}

export function listBannedIps() {
  const now = Date.now();
  const list = [];
  for (const [ip, entry] of bannedIps) {
    if (entry.until <= now) {
      bannedIps.delete(ip);
      continue;
    }
    list.push({ ip, reason: entry.reason, until: entry.until });
  }
  return list.sort((a, b) => b.until - a.until);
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
  const entry = isBanned(ip);
  if (entry) {
    throw new AppError("BLOCKED", `banned:${entry.reason}`);
  }
}

export function assertBrowserRequest(
  req,
  { requireCors = false, requireOrigin = true, requireFetchMetadata = false } = {}
) {
  const ip = clientIp(req);
  assertNotBanned(ip);

  const ua = String(req.get("user-agent") || "").trim();
  if (!ua || ua.length < 20 || BOT_UA_RE.test(ua)) {
    recordStrike(ip, "bot_ua");
    throw new AppError("BLOCKED", "bot_ua");
  }

  // Browser asli selalu mengirim Accept-Language.
  const acceptLang = String(req.get("accept-language") || "").trim();
  if (!acceptLang) {
    recordStrike(ip, "no_accept_lang");
    throw new AppError("BLOCKED", "no_accept_lang");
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
      throw new AppError("BLOCKED", "bad_origin");
    }
  }

  // Cek Sec-Fetch-* header (wajib bila requireFetchMetadata=true).
  const secSite = String(req.get("sec-fetch-site") || "").toLowerCase();
  const secMode = String(req.get("sec-fetch-mode") || "").toLowerCase();
  if (requireFetchMetadata ? secSite !== "same-origin" : Boolean(secSite) && secSite !== "same-origin") {
    recordStrike(ip, "cross_site");
    throw new AppError("BLOCKED", "cross_site");
  }
  if (requireCors && (requireFetchMetadata ? secMode !== "cors" : Boolean(secMode) && secMode !== "cors")) {
    recordStrike(ip, "bad_mode");
    throw new AppError("BLOCKED", "bad_mode");
  }
}

export function issueSessionToken(req, res, { verified = false } = {}) {
  ensureSweeper();
  const ip = clientIp(req);
  assertBrowserRequest(req, { requireCors: true, requireOrigin: true, requireFetchMetadata: true });

  const iat = Date.now();
  const nonce = crypto.randomBytes(12).toString("base64url");
  const ver = verified ? "v1" : "v0";
  const uah = uaHash(req.get("user-agent"));
  const payload = `${nonce}.${iat}.${ver}.${uah}.${ip}`;
  const sig = signPayload(payload);
  const cookieVal = signPayload(`ck:${payload}`).slice(0, 32);

  if (res) {
    res.cookie(SESSION_COOKIE_NAME, cookieVal, {
      httpOnly: true,
      secure: isHttpsRequest(req),
      sameSite: "strict",
      path: "/api",
      maxAge: SESSION_TTL_MS,
    });
  }

  return {
    token: `${nonce}.${iat}.${ver}.${sig}`,
    minDwellMs: verified ? 0 : MIN_DWELL_MS,
    ttlMs: SESSION_TTL_MS,
    verified,
    pow: { difficulty: config.powDifficulty },
  };
}

export function verifySessionToken(req, targetUrl = "") {
  ensureSweeper();
  const ip = clientIp(req);
  const raw = String(req.get("x-buzzle-session") || "").trim();
  if (!raw || raw.length > 200) {
    recordStrike(ip, "missing_session");
    throw new AppError("BLOCKED", "missing_session");
  }

  const parts = raw.split(".");
  let nonce;
  let iatStr;
  let ver;
  let sig;
  let legacy = false;
  if (parts.length === 4) {
    [nonce, iatStr, ver, sig] = parts;
    if (ver !== "v0" && ver !== "v1") {
      recordStrike(ip, "bad_session_ver");
      throw new AppError("BLOCKED", "bad_session_ver");
    }
  } else if (parts.length === 3) {
    [nonce, iatStr, sig] = parts;
    ver = "v0";
    legacy = true;
  } else {
    recordStrike(ip, "bad_session_fmt");
    throw new AppError("BLOCKED", "bad_session_fmt");
  }

  const iat = Number(iatStr);
  if (!nonce || !Number.isSafeInteger(iat)) {
    recordStrike(ip, "bad_session_iat");
    throw new AppError("BLOCKED", "bad_session_iat");
  }

  const now = Date.now();
  if (now - iat > SESSION_TTL_MS || iat > now + 5_000) {
    throw new AppError("BLOCKED", "session_expired");
  }

  const uah = uaHash(req.get("user-agent"));
  const payload = legacy ? `${nonce}.${iat}.${uah}.${ip}` : `${nonce}.${iat}.${ver}.${uah}.${ip}`;
  const expectedSig = signPayload(payload);
  if (!timingSafeEqualStr(sig, expectedSig)) {
    recordStrike(ip, "bad_session_sig");
    throw new AppError("BLOCKED", "bad_session_sig");
  }

  // Cookie HttpOnly SameSite=Strict wajib cocok dengan sesi yang diterbitkan.
  const cookieVal = getCookie(req, SESSION_COOKIE_NAME);
  const expectedCookie = signPayload(`ck:${payload}`).slice(0, 32);
  if (!cookieVal || !timingSafeEqualStr(cookieVal, expectedCookie)) {
    recordStrike(ip, "bad_session_cookie");
    throw new AppError("BLOCKED", "bad_session_cookie");
  }

  // Sesi belum terverifikasi Turnstile wajib memenuhi min dwell time.
  if (ver !== "v1" && now - iat < MIN_DWELL_MS) {
    recordStrike(ip, "too_fast");
    throw new AppError("BLOCKED", "too_fast");
  }

  // Proof-of-Work SHA-256 terikat token sesi + URL target.
  const proof = String(req.get("x-buzzle-proof") || "").trim();
  if (!targetUrl || !POW_NONCE_RE.test(proof)) {
    recordStrike(ip, "missing_pow");
    throw new AppError("BLOCKED", "missing_pow");
  }
  const digest = crypto
    .createHash("sha256")
    .update(`${raw}:${targetUrl}:${proof}`)
    .digest();
  if (!hasLeadingZeroBits(digest, config.powDifficulty)) {
    recordStrike(ip, "bad_pow");
    throw new AppError("BLOCKED", "bad_pow");
  }

  // Single-use nonce: mencegah replay token yang sama oleh scraper.
  if (usedNonces.has(nonce)) {
    recordStrike(ip, "replay_session");
    throw new AppError("BLOCKED", "replay_session");
  }
  usedNonces.set(nonce, iat + SESSION_TTL_MS);

  // Cooldown antar resolve per IP untuk meredam burst fetch/headless.
  const prev = lastResolveAt.get(ip) || 0;
  if (now - prev < RESOLVE_COOLDOWN_MS) {
    throw new AppError("RATE_LIMITED", "cooldown");
  }
  lastResolveAt.set(ip, now);

  return { verified: ver === "v1" };
}

export async function verifyTurnstile(req, expectedAction = "resolve") {
  if (!config.turnstileSecret) return;
  ensureSweeper();
  const ip = clientIp(req);
  const token = String(req.get("x-turnstile-token") || "").trim();
  if (!token || token.length < 20 || token.length > 2048) {
    recordStrike(ip, "missing_turnstile");
    throw new AppError("BLOCKED", "missing_turnstile");
  }

  const tokenHash = crypto.createHash("sha256").update(token).digest("base64url");
  if (usedTurnstileTokens.has(tokenHash)) {
    recordStrike(ip, "replay_turnstile");
    throw new AppError("BLOCKED", "replay_turnstile");
  }
  usedTurnstileTokens.set(tokenHash, Date.now() + TURNSTILE_REPLAY_TTL_MS);

  let data = null;
  try {
    const body = new URLSearchParams({
      secret: config.turnstileSecret,
      response: token,
      remoteip: ip,
    });
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`turnstile_http_${response.status}`);
    data = await response.json();
  } catch {
    // Fail-closed saat Cloudflare tidak terjangkau, tanpa menambah strike user.
    throw new AppError("BLOCKED", "turnstile_net");
  }

  const hostOk =
    config.allowedHosts.size === 0 ||
    (typeof data?.hostname === "string" &&
      config.allowedHosts.has(data.hostname.toLowerCase()));
  const actionOk = !expectedAction || data?.action === expectedAction;

  if (data?.success !== true || !hostOk || !actionOk) {
    recordStrike(ip, "bad_turnstile");
    throw new AppError("BLOCKED", "bad_turnstile");
  }
}
