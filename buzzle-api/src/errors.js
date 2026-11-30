export const HTTP_STATUS = {
  INVALID_URL: 400,
  PRIVATE: 403,
  BLOCKED: 403,
  CAPTCHA: 403,
  UNSUPPORTED: 400,
  TOO_LARGE: 413,
  RANGE_INVALID: 416,
  BUSY: 429,
  RATE_LIMITED: 429,
  INTERNAL: 500,
};

export class AppError extends Error {
  constructor(code, reason = null) {
    super(code);
    this.name = "AppError";
    this.code = code in HTTP_STATUS ? code : "INTERNAL";
    this.reason = reason;
  }
}

// Urutan penting: pola paling spesifik lebih dulu. Pesan internal scraper
// tidak pernah diteruskan ke client, hanya kodenya.
const RULES = [
  [/third-party fallback disabled|fallback pihak ketiga/i, "UNSUPPORTED"],
  [/ukuran|melebihi batas|too large|size limit/i, "TOO_LARGE"],
  [/http 404|http 410|tidak tersedia|not found|deleted|dihapus/i, "PRIVATE"],
  [/privat|private|protected|login|sign in|butuh akun|tidak bisa diambil/i, "PRIVATE"],
  [/tidak valid|invalid|kosong|tautan .*tidak|link .*tidak/i, "INVALID_URL"],
  [/http 401|http 403|http 429|forbidden|unauthorized|blocked|diblokir|captcha|rate limit/i, "BLOCKED"],
  [/abort|timeout|timed out|etimedout|econnreset|enotfound|econnrefused|fetch failed/i, "INTERNAL"],
];

export function toAppError(error) {
  if (error instanceof AppError) return error;
  const message = String(error?.message || "");
  for (const [pattern, code] of RULES) {
    if (pattern.test(message)) return new AppError(code);
  }
  return new AppError("INTERNAL");
}

export function errorBody(code) {
  return { ok: false, error: code };
}
