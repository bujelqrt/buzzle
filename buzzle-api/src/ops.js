import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import express from "express";
import rateLimit from "express-rate-limit";
import { config } from "./config.js";
import { banIp, clientIp, listBannedIps, unbanIp } from "./anti-scrape.js";
import { logApiEvent, wibTimestamp } from "./logger.js";
import { getHealthSnapshot, runHealthCheck, setSampleUrl } from "./health.js";
import { getTrafficStats } from "./stats.js";

const LOG_FILE = process.env.BUZZLE_LOG_FILE || "/var/log/buzzle/access.log";
const ADMIN_COOKIE = "bz_adm";
const STATE_COOKIE = "bz_oauth_state";
const ADMIN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_TAIL_BYTES = 256 * 1024;

const SUSPICIOUS_PATH_RE =
  /(\/\.git|\/\.env|\/wp-|\/xmlrpc|\/phpmyadmin|\/admin|\/cgi-bin|\/actuator|\/vendor\/phpunit|\.php$)/i;

function sign(prefix, data) {
  return crypto
    .createHmac("sha256", config.tokenSecret)
    .update(`${prefix}:${data}`)
    .digest("base64url");
}

function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function getCookie(req, name) {
  const header = String(req.get("cookie") || "");
  if (!header) return "";
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 1) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return "";
}

function isHttps(req) {
  return Boolean(req.secure || String(req.get("x-forwarded-proto") || "").toLowerCase() === "https");
}

function siteOrigin(req) {
  if (config.allowedOrigins.size > 0) return Array.from(config.allowedOrigins)[0];
  const proto = isHttps(req) ? "https" : "http";
  return `${proto}://${req.get("host") || "127.0.0.1:4000"}`;
}

function encodeAdminToken(user) {
  const now = Date.now();
  const payload = Buffer.from(
    JSON.stringify({
      email: user.email,
      name: user.name || user.email,
      picture: user.picture || "",
      iat: now,
      exp: now + ADMIN_TTL_MS,
    })
  ).toString("base64url");
  return `${payload}.${sign("adm", payload)}`;
}

function decodeAdminToken(raw) {
  if (!raw || raw.length > 2048) return null;
  const dot = raw.indexOf(".");
  if (dot < 1) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!timingSafeEqualStr(sig, sign("adm", payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data?.email || !Number.isFinite(data.exp) || data.exp <= Date.now()) return null;
    if (!config.adminEmails.has(String(data.email).toLowerCase())) return null;
    return {
      email: String(data.email).toLowerCase(),
      name: String(data.name || data.email).slice(0, 80),
      picture: String(data.picture || "").slice(0, 300),
    };
  } catch {
    return null;
  }
}

function requireAdmin(req, res, next) {
  const user = decodeAdminToken(getCookie(req, ADMIN_COOKIE));
  if (!user) {
    res.status(401).json({ ok: false, error: "UNAUTHORIZED" });
    return;
  }
  req.adminUser = user;
  next();
}

function requireSameOrigin(req, res, next) {
  if (config.allowedOrigins.size > 0) {
    const origin = String(req.get("origin") || "").toLowerCase();
    if (!origin || !config.allowedOrigins.has(origin)) {
      res.status(403).json({ ok: false, error: "FORBIDDEN" });
      return;
    }
  }
  const secSite = String(req.get("sec-fetch-site") || "").toLowerCase();
  if (secSite && secSite !== "same-origin") {
    res.status(403).json({ ok: false, error: "FORBIDDEN" });
    return;
  }
  next();
}

function readTailLines(file, maxBytes = MAX_TAIL_BYTES) {
  if (!fs.existsSync(file)) return [];
  const stat = fs.statSync(file);
  if (stat.size === 0) return [];
  const size = Math.min(stat.size, maxBytes);
  const start = stat.size - size;
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.allocUnsafe(size);
    fs.readSync(fd, buf, 0, size, start);
    let text = buf.toString("utf8");
    if (start > 0) {
      const nl = text.indexOf("\n");
      if (nl !== -1) text = text.slice(nl + 1);
    }
    return text.split(/\r?\n/).filter(Boolean);
  } finally {
    fs.closeSync(fd);
  }
}

function parseLogLine(raw) {
  const apiMatch = raw.match(
    /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\s+API\s+(\S+)\s+(\S+)\s+(\S+)\s+(\d+)ms\s+(.*)$/
  );
  if (apiMatch) {
    const [, date, time, event, platform, status, msStr, rest] = apiMatch;
    return {
      kind: "API",
      date,
      time,
      event,
      platform,
      status,
      ms: Number(msStr) || 0,
      rest,
      raw,
    };
  }
  const webMatch = raw.match(
    /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\s+WEB\s+(\S+)\s+(\S+)\s+(.*)$/
  );
  if (webMatch) {
    const [, date, time, method, reqPath, rest] = webMatch;
    return {
      kind: "WEB",
      date,
      time,
      method,
      path: reqPath,
      suspicious: SUSPICIOUS_PATH_RE.test(reqPath),
      rest,
      raw,
    };
  }
  return { kind: "RAW", date: "", time: "", raw };
}

export function createOpsRouter() {
  const router = express.Router();

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ ok: false, error: "RATE_LIMITED" }),
  });

  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    next();
  });

  // 1) Mulai Google OAuth 2.0
  router.get("/auth/google", authLimiter, (req, res) => {
    if (!config.googleClientId || !config.googleClientSecret || config.adminEmails.size === 0) {
      res.status(503).json({ ok: false, error: "OAUTH_NOT_CONFIGURED" });
      return;
    }
    const nonce = crypto.randomBytes(24).toString("base64url");
    const state = `${nonce}.${sign("oauth", nonce)}`;
    res.cookie(STATE_COOKIE, state, {
      httpOnly: true,
      secure: isHttps(req),
      sameSite: "lax",
      path: "/api/ops",
      maxAge: STATE_TTL_MS,
    });
    const redirectUri = `${siteOrigin(req)}/api/ops/auth/callback`;
    const params = new URLSearchParams({
      client_id: config.googleClientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state,
      prompt: "select_account",
    });
    res.redirect(302, `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  });

  // 2) Callback Google OAuth 2.0
  router.get("/auth/callback", authLimiter, async (req, res) => {
    const opsUrl = config.opsPath;
    const clearState = () =>
      res.clearCookie(STATE_COOKIE, {
        httpOnly: true,
        secure: isHttps(req),
        sameSite: "lax",
        path: "/api/ops",
      });

    try {
      if (!config.googleClientId || !config.googleClientSecret) {
        clearState();
        res.redirect(302, `${opsUrl}?err=config`);
        return;
      }
      const code = String(req.query.code || "").trim();
      const state = String(req.query.state || "").trim();
      const cookieState = getCookie(req, STATE_COOKIE);
      clearState();

      if (!code || !state || !cookieState || !timingSafeEqualStr(state, cookieState)) {
        logApiEvent({
          event: "ops_auth",
          platform: "google",
          status: "BLOCKED",
          ms: 0,
          ip: clientIp(req),
          ua: req.get("user-agent"),
          reason: "bad_oauth_state",
        });
        res.redirect(302, `${opsUrl}?err=state`);
        return;
      }

      const redirectUri = `${siteOrigin(req)}/api/ops/auth/callback`;
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: config.googleClientId,
          client_secret: config.googleClientSecret,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!tokenRes.ok) {
        res.redirect(302, `${opsUrl}?err=token`);
        return;
      }
      const tokenJson = await tokenRes.json();
      if (!tokenJson?.access_token) {
        res.redirect(302, `${opsUrl}?err=token`);
        return;
      }

      const userRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!userRes.ok) {
        res.redirect(302, `${opsUrl}?err=userinfo`);
        return;
      }
      const profile = await userRes.json();
      const email = String(profile?.email || "").trim().toLowerCase();
      if (profile?.email_verified !== true || !email || !config.adminEmails.has(email)) {
        logApiEvent({
          event: "ops_auth",
          platform: "google",
          status: "BLOCKED",
          ms: 0,
          ip: clientIp(req),
          ua: req.get("user-agent"),
          reason: "not_admin_email",
        });
        res.redirect(302, `${opsUrl}?err=forbidden`);
        return;
      }

      const admToken = encodeAdminToken({
        email,
        name: profile.name || email,
        picture: profile.picture || "",
      });
      res.cookie(ADMIN_COOKIE, admToken, {
        httpOnly: true,
        secure: isHttps(req),
        sameSite: "lax",
        path: "/api/ops",
        maxAge: ADMIN_TTL_MS,
      });
      logApiEvent({
        event: "ops_auth",
        platform: "google",
        status: "OK",
        ms: 0,
        ip: clientIp(req),
        ua: req.get("user-agent"),
      });
      res.redirect(302, opsUrl);
    } catch {
      res.redirect(302, `${opsUrl}?err=oauth`);
    }
  });

  // 3) Logout
  router.post("/auth/logout", requireSameOrigin, (req, res) => {
    res.clearCookie(ADMIN_COOKIE, {
      httpOnly: true,
      secure: isHttps(req),
      sameSite: "lax",
      path: "/api/ops",
    });
    res.json({ ok: true });
  });

  // 4) Cek sesi admin
  router.get("/me", requireAdmin, (req, res) => {
    res.json({ ok: true, user: req.adminUser, opsPath: config.opsPath });
  });

  // 5) Ringkasan server + statistik (1d / 7d / 30d) + ban + health platform
  router.get("/overview", requireAdmin, (req, res) => {
    const range = String(req.query.range || "1d").toLowerCase();
    const traffic = getTrafficStats(range);
    const mem = process.memoryUsage();
    const totalRamMb = Math.round(os.totalmem() / 1024 / 1024);
    const freeRamMb = Math.round(os.freemem() / 1024 / 1024);
    const usedRamPct = totalRamMb > 0 ? Math.round(((totalRamMb - freeRamMb) / totalRamMb) * 100) : 0;
    let diskFreeMb = null;
    let diskTotalMb = null;
    let diskUsedPct = null;
    try {
      const st = fs.statfsSync("/");
      const bsize = Number(st.bsize) || 4096;
      const total = Number(st.blocks) * bsize;
      const free = Number(st.bfree) * bsize;
      const avail = Number(st.bavail) * bsize;
      diskFreeMb = Math.round(avail / 1024 / 1024);
      diskTotalMb = Math.round(total / 1024 / 1024);
      diskUsedPct = total > 0 ? Math.round(((total - free) / total) * 100) : 0;
    } catch {
      /* abaikan bila statfs gagal */
    }
    const now = Date.now();
    const bans = listBannedIps().map((b) => ({
      ip: b.ip,
      reason: b.reason,
      untilWib: wibTimestamp(new Date(b.until)),
      remainingMin: Math.max(1, Math.ceil((b.until - now) / 60_000)),
    }));
    res.json({
      ok: true,
      nowWib: wibTimestamp(),
      traffic,
      server: {
        uptimeSec: Math.floor(process.uptime()),
        rssMb: Math.round(mem.rss / 1024 / 1024),
        heapMb: Math.round(mem.heapUsed / 1024 / 1024),
        totalRamMb,
        usedRamPct,
        diskFreeMb,
        diskTotalMb,
        diskUsedPct,
        load1m: Number((os.loadavg()[0] || 0).toFixed(2)),
        nodeVersion: process.version,
        enabledPlatforms: config.enabledPlatforms.size,
      },
      bans,
      health: getHealthSnapshot(),
    });
  });

  // 6) Log terpadu terbaru (maks 300 baris)
  router.get("/logs", requireAdmin, (req, res) => {
    const limit = Math.min(300, Math.max(10, Number(req.query.limit) || 150));
    const filter = String(req.query.filter || "all").toLowerCase();
    const query = String(req.query.q || "").trim().toLowerCase();

    const lines = readTailLines(LOG_FILE);
    const parsed = [];
    for (let i = lines.length - 1; i >= 0 && parsed.length < limit; i -= 1) {
      const item = parseLogLine(lines[i]);
      if (filter === "api" && item.kind !== "API") continue;
      if (filter === "web" && item.kind !== "WEB") continue;
      if (
        filter === "blocked" &&
        !(
          (item.kind === "API" &&
            (item.status === "BLOCKED" || item.status === "BANNED" || item.status === "RATE_LIMITED")) ||
          (item.kind === "WEB" && item.suspicious)
        )
      ) {
        continue;
      }
      if (query && !item.raw.toLowerCase().includes(query)) continue;
      parsed.push(item);
    }

    res.json({ ok: true, count: parsed.length, items: parsed });
  });

  // 7) Ban & Unban IP manual (mencegah ban IP lokal atau IP admin sendiri)
  router.post("/ban", requireAdmin, requireSameOrigin, (req, res) => {
    const ip = String(req.body?.ip || "").trim().replace(/^::ffff:/i, "");
    const hours = Math.min(72, Math.max(1, Number(req.body?.hours) || 6));
    const adminIp = clientIp(req);
    if (!ip || ip.length > 64 || !/^[0-9a-fA-F:.]+$/.test(ip)) {
      res.status(400).json({ ok: false, error: "Format IP tidak valid." });
      return;
    }
    if (ip === "127.0.0.1" || ip === "::1" || ip === adminIp) {
      res.status(400).json({ ok: false, error: "Tidak bisa memblokir IP lokal atau IP sendiri." });
      return;
    }
    banIp(ip, hours * 60 * 60 * 1000, "manual");
    logApiEvent({
      event: "ops_ban",
      platform: "manual",
      status: "BANNED",
      ms: 0,
      ip,
      ua: `admin:${req.adminUser.email}`,
      reason: `manual_${hours}h`,
    });
    res.json({ ok: true, ip, hours });
  });

  router.post("/unban", requireAdmin, requireSameOrigin, (req, res) => {
    const ip = String(req.body?.ip || "").trim();
    if (!ip || ip.length > 64) {
      res.status(400).json({ ok: false, error: "INVALID_IP" });
      return;
    }
    const removed = unbanIp(ip);
    res.json({ ok: true, removed });
  });

  // 8) Simpan URL sampel uji per platform
  router.post("/health/sample", requireAdmin, requireSameOrigin, (req, res) => {
    try {
      const platform = String(req.body?.platform || "").trim().toLowerCase();
      const url = String(req.body?.url || "").trim();
      const saved = setSampleUrl(platform, url);
      res.json({ ok: true, platform, url: saved, health: getHealthSnapshot() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message || "INVALID_URL" });
    }
  });

  // 9) Jalankan tes platform (1 platform sinkron; semua platform di background agar UI bisa live-poll)
  router.post("/health/run", requireAdmin, requireSameOrigin, async (req, res) => {
    try {
      const platform = String(req.body?.platform || "").trim().toLowerCase();
      if (!platform) {
        const current = getHealthSnapshot();
        if (!current.running) {
          void runHealthCheck({ platform: "", trigger: "manual" });
        }
        res.json({ ok: true, started: !current.running, running: true, snapshot: getHealthSnapshot() });
        return;
      }
      const result = await runHealthCheck({ platform, trigger: "manual" });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message || "HEALTH_FAILED" });
    }
  });

  return router;
}
