import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PLATFORM_INFO } from "./platforms.js";

export const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile(path.join(rootDir, ".env"));

function positiveNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const DEFAULT_ENABLED_PLATFORMS = "tiktok,instagram,threads,x,facebook,youtube,soundcloud,mediafire,bilibili";

function parseEnabledPlatforms(value) {
  const valid = new Set(PLATFORM_INFO.map((p) => p.id));
  return new Set(
    String(value ?? DEFAULT_ENABLED_PLATFORMS)
      .split(",")
      .map((id) => id.trim().toLowerCase())
      .filter((id) => valid.has(id))
  );
}

function parseAllowedOrigins(value) {
  const origins = new Set();
  const hosts = new Set();
  for (const raw of String(value || "").split(",")) {
    const item = raw.trim();
    if (!item) continue;
    try {
      const u = new URL(item);
      origins.add(u.origin.toLowerCase());
      hosts.add(u.hostname.toLowerCase());
    } catch {
      /* abaikan origin tidak valid */
    }
  }
  return { origins, hosts };
}

const allowed = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);

function parseEmailList(value) {
  return new Set(
    String(value || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.includes("@"))
  );
}

export const config = {
  rootDir,
  host: process.env.HOST || "127.0.0.1",
  port: positiveNumber(process.env.PORT, 4000),
  tokenSecret: process.env.TOKEN_SECRET || "",
  turnstileSecret: String(process.env.TURNSTILE_SECRET_KEY || "").trim(),
  powDifficulty: Math.min(22, Math.max(12, Math.floor(positiveNumber(process.env.POW_DIFFICULTY, 12)))),
  googleClientId: String(process.env.GOOGLE_CLIENT_ID || "").trim(),
  googleClientSecret: String(process.env.GOOGLE_CLIENT_SECRET || "").trim(),
  adminEmails: parseEmailList(process.env.ADMIN_EMAILS),
  opsPath: String(process.env.OPS_PATH || "/ops-buzzle").trim() || "/ops-buzzle",
  allowedOrigins: allowed.origins,
  allowedHosts: allowed.hosts,
  tokenTtlMs: 10 * 60 * 1000,
  maxDownloadBytes: Math.floor(positiveNumber(process.env.MAX_DOWNLOAD_MB, 100) * 1024 * 1024),
  allowThirdPartyFallback:
    String(process.env.ALLOW_THIRD_PARTY_FALLBACK ?? "true").toLowerCase() !== "false",
  bilibiliCookie: process.env.BILIBILI_COOKIE || "",
  enabledPlatforms: parseEnabledPlatforms(process.env.ENABLED_PLATFORMS),
  resolveTimeoutMs: 20_000,
  downloadTimeoutMs: 300_000,
  globalConcurrency: 2,
  // Koneksi preview/stream aktif dibatasi terpisah agar seek tidak
  // menghabiskan slot download/resolve.
  streamConcurrency: 3,
  rateLimitWindowMs: 60_000,
  rateLimitResolve: 6,
  rateLimitDownload: 4,
};
