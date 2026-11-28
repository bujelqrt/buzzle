import dns from "node:dns/promises";
import net from "node:net";
import { AppError } from "./errors.js";

export const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const MAX_REDIRECTS = 5;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

function normalizeHost(host) {
  return String(host || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

export function hostMatches(host, suffixes) {
  const h = normalizeHost(host);
  if (!h) return false;
  for (const suffix of suffixes) {
    const s = String(suffix).toLowerCase();
    if (h === s || h.endsWith(`.${s}`)) return true;
  }
  return false;
}

export function isPrivateIp(address) {
  const family = net.isIP(address);
  if (family === 4) {
    const p = address.split(".").map(Number);
    if (p.length !== 4 || p.some((n) => !Number.isInteger(n))) return true;
    if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 192 && p[1] === 0 && (p[2] === 0 || p[2] === 2)) return true;
    if (p[0] === 198 && (p[1] === 18 || p[1] === 19)) return true;
    if (p[0] === 198 && p[1] === 51 && p[2] === 100) return true;
    if (p[0] === 203 && p[1] === 0 && p[2] === 113) return true;
    if (p[0] >= 224) return true;
    return false;
  }
  if (family === 6) {
    const a = address.toLowerCase();
    if (a === "::" || a === "::1") return true;
    if (a.startsWith("::ffff:")) {
      const mapped = a.slice(7);
      if (net.isIP(mapped) === 4) return isPrivateIp(mapped);
      return true;
    }
    if (a.startsWith("fc") || a.startsWith("fd")) return true;
    if (/^fe[89ab]/.test(a)) return true;
    if (a.startsWith("ff")) return true;
    if (a.startsWith("2001:db8")) return true;
    return false;
  }
  return true;
}

export async function assertPublicHost(host) {
  const h = normalizeHost(host);
  if (!h) throw new AppError("BLOCKED");
  if (net.isIP(h)) {
    if (isPrivateIp(h)) throw new AppError("BLOCKED");
    return;
  }
  let addresses;
  try {
    addresses = await dns.lookup(h, { all: true, verbatim: true });
  } catch {
    throw new AppError("BLOCKED");
  }
  if (!addresses.length) throw new AppError("BLOCKED");
  for (const { address } of addresses) {
    if (isPrivateIp(address)) throw new AppError("BLOCKED");
  }
}

export function assertAllowedHost(host, allowlist, code = "BLOCKED") {
  if (!hostMatches(host, allowlist)) throw new AppError(code);
}

/**
 * Fetch dengan redirect manual: setiap hop harus https, ada di allowlist,
 * dan resolve ke IP publik. Mode probe tidak mengambil body, hanya
 * mengembalikan URL final + status.
 */
export async function fetchFollowingAllowed(input, options = {}) {
  const {
    allowlist,
    referer,
    signal,
    userAgent = USER_AGENT,
    probe = false,
    method = "GET",
    headers: extraHeaders = {},
  } = options;
  let current = String(input);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let url;
    try {
      url = new URL(current);
    } catch {
      throw new AppError("INVALID_URL");
    }
    if (url.protocol !== "https:") throw new AppError("INVALID_URL");
    assertAllowedHost(url.hostname, allowlist);
    await assertPublicHost(url.hostname);

    const headers = { ...extraHeaders, "User-Agent": userAgent, Accept: "*/*" };
    if (referer) headers.Referer = referer;

    const response = await fetch(url, { method, redirect: "manual", signal, headers });

    if (REDIRECT_STATUS.has(response.status)) {
      const location = response.headers.get("location");
      try {
        await response.body?.cancel();
      } catch {
        /* body sudah tidak terpakai */
      }
      if (!location) throw new AppError("BLOCKED");
      const next = new URL(location, url);
      if (next.protocol !== "https:") throw new AppError("BLOCKED");
      current = next.toString();
      continue;
    }

    if (probe) {
      try {
        await response.body?.cancel();
      } catch {
        /* abaikan */
      }
      return { url: current, status: response.status };
    }

    return { response, url: current };
  }

  throw new AppError("BLOCKED");
}
