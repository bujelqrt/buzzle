const TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 50;
const store = new Map();

export function cacheGet(key) {
  const entry = store.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    return null;
  }
  // Sentuh ulang agar urutan Map menjadi LRU.
  store.delete(key);
  store.set(key, entry);
  return entry.payload;
}

export function cacheSet(key, payload) {
  if (!key) return;
  if (store.has(key)) store.delete(key);
  store.set(key, { payload, expiresAt: Date.now() + TTL_MS });
  while (store.size > MAX_ENTRIES) {
    store.delete(store.keys().next().value);
  }
}
