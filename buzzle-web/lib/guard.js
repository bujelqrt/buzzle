const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const SCRIPT_TIMEOUT_MS = 10_000;
const CHALLENGE_TIMEOUT_MS = 15_000;
const TOKEN_MAX_AGE_MS = 240_000;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const encoder = new TextEncoder();
const words = new Uint32Array(64);

function sha256FirstWord(buf, view, totalLen) {
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      words[i] = view.getUint32(offset + (i << 2), false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = words[i - 15];
      const w2 = words[i - 2];
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + words[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return h0;
}

export async function solvePow(sessionToken, url, difficulty = 12) {
  if (!sessionToken || !url) return "";
  const bits = Math.min(22, Math.max(12, Number(difficulty) || 12));
  const shift = 32 - bits;
  const prefixBytes = encoder.encode(`${sessionToken}:${url}:`);
  const prefixLen = prefixBytes.length;
  const maxTotalLen = ((prefixLen + 16 + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(maxTotalLen);
  buf.set(prefixBytes, 0);
  const view = new DataView(buf.buffer);
  const maxIter = 2_000_000;

  for (let n = 0; n < maxIter; n += 1) {
    const nonce = n.toString(36);
    const nLen = nonce.length;
    for (let i = 0; i < nLen; i += 1) {
      buf[prefixLen + i] = nonce.charCodeAt(i);
    }
    const msgLen = prefixLen + nLen;
    const totalLen = ((msgLen + 9 + 63) >> 6) << 6;
    buf[msgLen] = 0x80;
    buf.fill(0, msgLen + 1, totalLen - 8);
    const bitLen = msgLen * 8;
    view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(totalLen - 4, bitLen >>> 0, false);

    if (sha256FirstWord(buf, view, totalLen) >>> shift === 0) {
      return nonce;
    }
    if ((n & 8191) === 8191) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return "";
}

let scriptPromise = null;

export function preloadTurnstile() {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(null);
  }
  if (window.turnstile?.render) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!val) scriptPromise = null;
      resolve(val);
    };

    const timer = setTimeout(() => finish(null), SCRIPT_TIMEOUT_MS);

    const existing = document.querySelector('script[data-buzzle-ts="1"]');
    if (existing) {
      const poll = setInterval(() => {
        if (window.turnstile?.render) {
          clearInterval(poll);
          finish(window.turnstile);
        } else if (settled) {
          clearInterval(poll);
        }
      }, 50);
      return;
    }

    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.dataset.buzzleTs = "1";
    script.onload = () => {
      if (window.turnstile?.render) {
        finish(window.turnstile);
        return;
      }
      const poll = setInterval(() => {
        if (window.turnstile?.render) {
          clearInterval(poll);
          finish(window.turnstile);
        } else if (settled) {
          clearInterval(poll);
        }
      }, 50);
    };
    script.onerror = () => finish(null);
    document.head.appendChild(script);
  });

  return scriptPromise;
}

const ts = {
  api: null,
  siteKey: "",
  action: "",
  host: null,
  widgetId: null,
  readyToken: "",
  readyAt: 0,
  inFlight: false,
  interactivePending: false,
  allowInteractive: false,
  waiter: null,
};

function hideHost(host) {
  if (!host) return;
  host.setAttribute("aria-hidden", "true");
  // Tetap di dalam viewport (bukan left:-9999px) agar Chrome mobile tidak men-throttle iframe Turnstile.
  Object.assign(host.style, {
    position: "fixed",
    left: "auto",
    top: "auto",
    right: "0",
    bottom: "0",
    width: "300px",
    height: "65px",
    opacity: "0",
    pointerEvents: "none",
    overflow: "hidden",
    display: "block",
    background: "transparent",
    zIndex: "-1",
  });
}

function showHost(host) {
  if (!host) return;
  host.removeAttribute("aria-hidden");
  Object.assign(host.style, {
    position: "fixed",
    left: "0",
    top: "0",
    right: "auto",
    bottom: "auto",
    width: "100vw",
    height: "100vh",
    opacity: "1",
    pointerEvents: "auto",
    overflow: "visible",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: "rgba(20, 20, 20, 0.72)",
    zIndex: "9999",
  });
}

export function revealTurnstileIfPending() {
  ts.allowInteractive = true;
  if (ts.interactivePending && ts.host) {
    showHost(ts.host);
  }
}

function resetWidgetInBackground() {
  if (!ts.api || ts.widgetId === null || ts.widgetId === undefined) return;
  ts.inFlight = true;
  setTimeout(() => {
    try {
      ts.api.reset(ts.widgetId);
    } catch {
      ts.inFlight = false;
    }
  }, 0);
}

export async function warmTurnstile(siteKey, action = "resolve") {
  if (!siteKey || typeof document === "undefined") return false;
  const api = await preloadTurnstile();
  if (!api?.render) return false;
  ts.api = api;

  if (
    ts.widgetId !== null &&
    ts.widgetId !== undefined &&
    ts.siteKey === siteKey &&
    ts.action === action &&
    ts.host?.isConnected
  ) {
    const fresh = ts.readyToken && Date.now() - ts.readyAt < TOKEN_MAX_AGE_MS;
    if (!fresh && !ts.inFlight) {
      ts.readyToken = "";
      ts.readyAt = 0;
      resetWidgetInBackground();
    }
    return true;
  }

  if (ts.widgetId !== null && ts.widgetId !== undefined) {
    try {
      api.remove(ts.widgetId);
    } catch {
      /* abaikan */
    }
  }
  ts.host?.remove();

  const host = document.createElement("div");
  hideHost(host);
  document.body.appendChild(host);

  ts.host = host;
  ts.siteKey = siteKey;
  ts.action = action;
  ts.readyToken = "";
  ts.readyAt = 0;
  ts.interactivePending = false;
  ts.inFlight = true;

  try {
    ts.widgetId = api.render(host, {
      sitekey: siteKey,
      action,
      execution: "render",
      appearance: "interaction-only",
      "refresh-expired": "auto",
      theme: "dark",
      callback: (token) => {
        ts.inFlight = false;
        ts.interactivePending = false;
        hideHost(ts.host);
        const tok = typeof token === "string" ? token : "";
        if (ts.waiter) {
          const resolve = ts.waiter;
          ts.waiter = null;
          resolve(tok);
          resetWidgetInBackground();
        } else {
          ts.readyToken = tok;
          ts.readyAt = Date.now();
        }
      },
      "expired-callback": () => {
        ts.readyToken = "";
        ts.readyAt = 0;
        ts.inFlight = true;
      },
      "error-callback": () => {
        ts.inFlight = false;
        ts.interactivePending = false;
        ts.readyToken = "";
        ts.readyAt = 0;
        hideHost(ts.host);
        if (ts.waiter) {
          const resolve = ts.waiter;
          ts.waiter = null;
          resolve("");
        }
      },
      "timeout-callback": () => {
        ts.inFlight = false;
        ts.interactivePending = false;
        ts.readyToken = "";
        ts.readyAt = 0;
        hideHost(ts.host);
        if (ts.waiter) {
          const resolve = ts.waiter;
          ts.waiter = null;
          resolve("");
        }
      },
      "before-interactive-callback": () => {
        ts.interactivePending = true;
        if (ts.waiter && ts.allowInteractive) showHost(ts.host);
      },
      "after-interactive-callback": () => {
        ts.interactivePending = false;
        hideHost(ts.host);
      },
    });
    if (ts.widgetId === undefined || ts.widgetId === null) {
      ts.inFlight = false;
      return false;
    }
    return true;
  } catch {
    ts.inFlight = false;
    ts.widgetId = null;
    return false;
  }
}

export async function getTurnstileToken(
  siteKey,
  action = "resolve",
  { allowInteractive = true } = {}
) {
  if (!siteKey || typeof document === "undefined") return "";
  ts.allowInteractive = Boolean(allowInteractive);

  // Jalur cepat (~0ms): pakai token yang sudah selesai disiapkan di latar belakang.
  if (
    ts.readyToken &&
    Date.now() - ts.readyAt < TOKEN_MAX_AGE_MS &&
    ts.siteKey === siteKey &&
    ts.action === action
  ) {
    const tok = ts.readyToken;
    ts.readyToken = "";
    ts.readyAt = 0;
    resetWidgetInBackground();
    return tok;
  }

  const ok = await warmTurnstile(siteKey, action);
  if (!ok) return "";

  if (ts.readyToken && Date.now() - ts.readyAt < TOKEN_MAX_AGE_MS) {
    const tok = ts.readyToken;
    ts.readyToken = "";
    ts.readyAt = 0;
    resetWidgetInBackground();
    return tok;
  }

  return new Promise((resolve) => {
    let settled = false;
    const done = (tok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ts.waiter === done) ts.waiter = null;
      hideHost(ts.host);
      resolve(typeof tok === "string" ? tok : "");
    };

    const timer = setTimeout(() => done(""), CHALLENGE_TIMEOUT_MS);
    ts.waiter = done;

    if (ts.interactivePending && ts.allowInteractive) {
      showHost(ts.host);
    } else if (!ts.inFlight) {
      resetWidgetInBackground();
    }
  });
}
