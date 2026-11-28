import crypto from "node:crypto";
import { config } from "./config.js";

// Map id -> entri media. Hanya disimpan di memori; tidak pernah ke disk.
const store = new Map();
let sweeper = null;

function ensureSweeper() {
  if (sweeper) return;
  sweeper = setInterval(() => {
    const now = Date.now();
    for (const [id, entry] of store) {
      if (entry.expiresAt <= now) store.delete(id);
    }
  }, 60_000);
  sweeper.unref();
}

function sign(id) {
  return crypto.createHmac("sha256", config.tokenSecret).update(id).digest("base64url");
}

export function issueToken(entry) {
  ensureSweeper();
  const id = crypto.randomBytes(18).toString("base64url");
  store.set(id, { ...entry, expiresAt: Date.now() + config.tokenTtlMs });
  return `${id}.${sign(id)}`;
}

// Token hanya sah untuk jalur yang sesuai dengan kind-nya. Token tidak
// dihapus saat dibaca agar stream bisa dipakai berulang selama TTL.
export function getTokenOfKind(token, kind) {
  const entry = getToken(token);
  if (!entry || entry.kind !== kind) return null;
  return entry;
}

export function getToken(token) {
  if (typeof token !== "string" || token.length < 8 || token.length > 200) return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const id = token.slice(0, dot);
  const signature = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(sign(id));
  if (signature.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(signature, expected)) return null;
  const entry = store.get(id);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    store.delete(id);
    return null;
  }
  return entry;
}
