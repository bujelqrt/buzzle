import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { PLATFORM_INFO, PLATFORMS, detectPlatform, isShortLinkHost } from "./platforms.js";
import { adapters } from "./adapters/index.js";
import { fetchFollowingAllowed } from "./net.js";
import { toAppError } from "./errors.js";
import { logApiEvent, wibTimestamp } from "./logger.js";

const LOG_DIR = path.dirname(process.env.BUZZLE_LOG_FILE || "/var/log/buzzle/access.log");
const HEALTH_FILE = path.join(LOG_DIR, "health.json");
const SAMPLES_FILE = path.join(LOG_DIR, "health-samples.json");

const INTERVAL_HOURS = 6;
const INTERVAL_MS = INTERVAL_HOURS * 60 * 60 * 1000;
const CHECK_TIMEOUT_MS = 15_000;
const STEP_DELAY_MS = 1200;

const DEFAULT_SAMPLES = {
  tiktok: "https://www.tiktok.com/@tiktok/video/7106594312292453675",
  instagram: "https://www.instagram.com/p/DRNypWnkXuR/",
  threads: "https://www.threads.com/@natgeo/post/DgAZWMmDcVB",
  x: "https://x.com/LucAuffret/status/1716085946016252251",
  facebook: "https://www.facebook.com/watch/?v=10153231379946729",
  youtube: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
  soundcloud: "https://soundcloud.com/nocopyrightsounds/warriyo-mortals-ft-laura-brehm-ncs-release",
  mediafire: "https://www.mediafire.com/file/y18iuhk9yjqo2vq/DIONYSUS+1200++FEATURE+PLUGINS.zip/file",
  bilibili: "https://www.bilibili.tv/id/video/4801464973138944",
  douyin: "https://www.douyin.com/video/7474112442390318394",
  rednote: "https://www.xiaohongshu.com/explore/69e4616e0000000023026c60",
  snackvideo: "https://www.snackvideo.com/@snackvideo/video/5256413826759439232",
};

let samples = null;
let state = {
  lastRunAt: 0,
  nextRunAt: 0,
  running: false,
  results: {},
};
let cronTimer = null;
let bootTimer = null;

function readJsonSafe(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonSafe(file, data) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    fs.renameSync(tmp, file);
  } catch {
    /* abaikan error tulis non-fatal */
  }
}

function ensureLoaded() {
  if (!samples) {
    const onDisk = readJsonSafe(SAMPLES_FILE, null);
    if (onDisk) {
      samples = { ...DEFAULT_SAMPLES, ...onDisk };
    } else {
      samples = { ...DEFAULT_SAMPLES };
      writeJsonSafe(SAMPLES_FILE, samples);
    }
  }
  if (!state.lastRunAt && Object.keys(state.results).length === 0) {
    const saved = readJsonSafe(HEALTH_FILE, null);
    if (saved && saved.results && typeof saved.results === "object") {
      state.lastRunAt = Number(saved.lastRunAt) || 0;
      state.results = saved.results;
    }
  }
}

function saveHealth() {
  writeJsonSafe(HEALTH_FILE, {
    lastRunAt: state.lastRunAt,
    results: state.results,
  });
}

export function setSampleUrl(platformId, rawUrl) {
  ensureLoaded();
  const id = String(platformId || "").trim().toLowerCase();
  if (!PLATFORMS[id]) {
    throw new Error("Platform tidak dikenal.");
  }
  const cleaned = String(rawUrl || "").trim();
  if (!cleaned) {
    delete samples[id];
    writeJsonSafe(SAMPLES_FILE, samples);
    return "";
  }
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error("URL tidak valid.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("URL harus diawali https://.");
  }
  const detected = detectPlatform(cleaned);
  if (detected !== id) {
    throw new Error(`URL bukan milik platform ${id}.`);
  }
  samples[id] = cleaned;
  writeJsonSafe(SAMPLES_FILE, samples);
  return cleaned;
}

async function testSinglePlatform(platformId) {
  const url = samples?.[platformId];
  const checkedAt = Date.now();
  if (!url) {
    return {
      status: "NO_SAMPLE",
      ms: 0,
      itemsCount: 0,
      error: null,
      checkedAt,
    };
  }
  if (!config.enabledPlatforms.has(platformId) || !adapters[platformId]) {
    return {
      status: "DISABLED",
      ms: 0,
      itemsCount: 0,
      error: "DISABLED",
      checkedAt,
    };
  }

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  timer.unref?.();

  try {
    const parsed = new URL(url);
    let target = url;
    if (isShortLinkHost(parsed.hostname)) {
      const probe = await fetchFollowingAllowed(url, {
        allowlist: PLATFORMS[platformId].hosts,
        signal: controller.signal,
        probe: true,
      });
      target = probe.url;
    }
    const meta = await Promise.race([
      adapters[platformId].resolve(target),
      new Promise((_, reject) => {
        controller.signal.addEventListener("abort", () => reject(new Error("timeout")), { once: true });
      }),
    ]);
    const items = Array.isArray(meta?.items) ? meta.items : [];
    if (items.length === 0) {
      return {
        status: "FAIL",
        ms: Date.now() - started,
        itemsCount: 0,
        error: "NO_ITEMS",
        checkedAt: Date.now(),
      };
    }
    return {
      status: "OK",
      ms: Date.now() - started,
      itemsCount: items.length,
      error: null,
      checkedAt: Date.now(),
    };
  } catch (err) {
    const appErr = toAppError(err);
    return {
      status: "FAIL",
      ms: Date.now() - started,
      itemsCount: 0,
      error: appErr.code || "INTERNAL",
      checkedAt: Date.now(),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runHealthCheck({ platform = "", trigger = "manual" } = {}) {
  ensureLoaded();
  if (state.running) {
    return { started: false, running: true, snapshot: getHealthSnapshot() };
  }

  const targetId = String(platform || "").trim().toLowerCase();
  const targets = targetId
    ? PLATFORM_INFO.filter((p) => p.id === targetId).map((p) => p.id)
    : PLATFORM_INFO.filter((p) => config.enabledPlatforms.has(p.id) && samples[p.id]).map((p) => p.id);

  if (targetId && targets.length === 0) {
    throw new Error("Platform tidak dikenal.");
  }

  state.running = true;
  const startedAll = Date.now();
  let okCount = 0;
  let failCount = 0;

  try {
    for (let i = 0; i < targets.length; i += 1) {
      const id = targets[i];
      const res = await testSinglePlatform(id);
      state.results[id] = res;
      if (res.status === "OK") okCount += 1;
      else if (res.status === "FAIL") failCount += 1;
      saveHealth();
      if (i < targets.length - 1) {
        await new Promise((r) => setTimeout(r, STEP_DELAY_MS));
      }
    }
    if (!targetId) {
      state.lastRunAt = Date.now();
      state.nextRunAt = state.lastRunAt + INTERVAL_MS;
      saveHealth();
    }
    logApiEvent({
      event: "health",
      platform: targetId || `${okCount}/${targets.length}`,
      status: failCount === 0 ? "OK" : "FAIL",
      ms: Date.now() - startedAll,
      ip: "127.0.0.1",
      ua: `cron:${trigger}`,
      reason: failCount > 0 ? `fail=${failCount}` : null,
    });
  } finally {
    state.running = false;
  }

  return { started: true, running: false, snapshot: getHealthSnapshot() };
}

export function getHealthSnapshot() {
  ensureLoaded();
  const platforms = PLATFORM_INFO.map(({ id, name }) => {
    const enabled = config.enabledPlatforms.has(id);
    const sampleUrl = samples[id] || "";
    const r = state.results[id] || null;
    const status = r
      ? r.status
      : !enabled
        ? "DISABLED"
        : sampleUrl
          ? "PENDING"
          : "NO_SAMPLE";
    return {
      id,
      name,
      enabled,
      sampleUrl,
      status,
      ms: r?.ms ?? null,
      itemsCount: r?.itemsCount ?? 0,
      error: r?.error ?? null,
      checkedAtWib: r?.checkedAt ? wibTimestamp(new Date(r.checkedAt)) : null,
    };
  });

  return {
    intervalHours: INTERVAL_HOURS,
    running: state.running,
    lastRunWib: state.lastRunAt ? wibTimestamp(new Date(state.lastRunAt)) : null,
    nextRunWib: state.nextRunAt ? wibTimestamp(new Date(state.nextRunAt)) : null,
    platforms,
  };
}

export function startHealthCron() {
  ensureLoaded();
  if (cronTimer) return;

  const now = Date.now();
  const age = state.lastRunAt ? now - state.lastRunAt : Infinity;
  if (age >= INTERVAL_MS) {
    state.nextRunAt = now + 45_000;
    bootTimer = setTimeout(() => {
      void runHealthCheck({ trigger: "boot" });
    }, 45_000);
    bootTimer.unref();
  } else {
    state.nextRunAt = state.lastRunAt + INTERVAL_MS;
  }

  cronTimer = setInterval(() => {
    void runHealthCheck({ trigger: "cron-6h" });
  }, INTERVAL_MS);
  cronTimer.unref();
}
