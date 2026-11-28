import { config } from "./config.js";

const BLOCKED_THIRD_PARTY = new Set(["tikwm.com", "api.fxtwitter.com"]);

/**
 * Jika ALLOW_THIRD_PARTY_FALLBACK=false, blokir panggilan ke layanan pihak
 * ketiga di layer jaringan. Scraper tidak diubah; ia memakai globalThis.fetch
 * yang sudah terpasang sebelum modul scraper di-import.
 */
export function installFetchGuard() {
  if (config.allowThirdPartyFallback) return;
  const realFetch = globalThis.fetch;
  globalThis.fetch = function guardedFetch(input, init) {
    let host = "";
    try {
      const raw = typeof input === "string" ? input : input?.url;
      host = new URL(raw).hostname.toLowerCase();
    } catch {
      host = "";
    }
    if (BLOCKED_THIRD_PARTY.has(host)) {
      throw new Error("third-party fallback disabled");
    }
    return realFetch(input, init);
  };
}
