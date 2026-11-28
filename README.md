# Buzzle

Monorepo untuk web downloader media **Buzzle** (backend API + frontend Next.js).

## Struktur

- `buzzle-api/` — Backend Express (Node.js ESM): `/api/platforms`, `/api/session`, `/api/resolve`, `/api/stream`, `/api/download`, `/api/thumb`, serta proteksi anti-scrape.
- `buzzle-web/` — Frontend Next.js App Router (TypeScript/React) dengan IntroLoader, RouteCurtain, animasi maskot pixel, dan tampilan unduhan per kategori (`Video`, `Audio`, `Gambar`, `File`).

## Menjalankan Lokal

### 1. Backend (`buzzle-api`)
```bash
cd buzzle-api
cp .env.example .env
# Isi TOKEN_SECRET (minimal 32 karakter, mis. openssl rand -hex 32)
npm install
npm start
```

### 2. Frontend (`buzzle-web`)
```bash
cd buzzle-web
npm install
NEXT_PUBLIC_SITE_URL=https://buzzle.dpdns.org npm run build
npm start
```
