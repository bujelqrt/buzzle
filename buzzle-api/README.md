# buzzle-api

Backend API downloader untuk Buzzle. Node.js >= 18, ESM, dependency hanya
`express` dan `express-rate-limit`. Scraper berasal dari paket `acrape`
(tidak diubah logikanya; hanya `import spawn` yang tidak terpakai dihapus).

## Menjalankan

```bash
npm install
cp .env.example .env          # lalu isi TOKEN_SECRET
openssl rand -hex 32          # contoh membuat TOKEN_SECRET
pm2 start ecosystem.config.cjs
```

Server bind ke `127.0.0.1:4000` (lihat `.env`). Caddy meneruskan
`/api/*` ke port 4000 dan sisanya ke frontend Next.js di port 3000.

### Variabel `.env`

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Alamat bind |
| `PORT` | `4000` | Port API |
| `TOKEN_SECRET` | — | Wajib, minimal 32 karakter, untuk HMAC token |
| `MAX_DOWNLOAD_MB` | `100` | Batas ukuran file download |
| `ALLOW_THIRD_PARTY_FALLBACK` | `true` | Izinkan `api.fxtwitter.com` (X) |
| `ENABLED_PLATFORMS` | `tiktok,instagram,x,facebook,youtube` | Platform yang dilayani `/api/resolve` |

Tidak ada secret di dalam kode. `.env` diabaikan oleh git.

## Endpoint

### `POST /api/resolve`

Body: `{ "url": "https://..." }`

Sukses:

```json
{
  "ok": true,
  "platform": "tiktok",
  "sourceUrl": "https://www.tiktok.com/@user/video/123",
  "postType": "video",
  "title": "...",
  "description": "...",
  "hashtags": ["tagar"],
  "author": {
    "name": "Nama tampilan",
    "username": "username",
    "avatar": "/api/thumb?token=..."
  },
  "thumbnail": "/api/thumb?token=...",
  "duration": 12,
  "publishedAt": "2026-01-01T00:00:00.000Z",
  "stats": { "views": 1, "likes": 2, "comments": 3, "shares": 4 },
  "music": { "title": "...", "author": "..." },
  "items": [
    {
      "type": "video",
      "label": "Video",
      "quality": "720p",
      "width": 1280,
      "height": 720,
      "ext": "mp4",
      "size": 123456,
      "token": "..."
    }
  ]
}
```

Semua field baru bersifat opsional. Nilai yang tidak tersedia dikirim `null`,
bukan ditebak. Bila ada, `thumbnail` dan `author.avatar` berupa URL proxy
`/api/thumb`, bukan URL CDN mentah. URL media asli tidak pernah dikirim ke
client. `token` berumur 10 menit dan hanya bisa dipakai di endpoint terkait.

`postType` bernilai `video`, `photo`, atau `mixed`. Post foto/slideshow
menghasilkan satu item `image` per gambar dengan label `Gambar 1`, `Gambar 2`,
dan seterusnya; bila ada musik, ditambahkan item `audio`. Resolve dibatasi
maksimal 20 detik; pengisian ukuran lewat HEAD dibatasi 3 detik dan paling
banyak 3 item agar tidak memperlambat resolve secara berlebihan.

Platform yang tidak tercantum di `ENABLED_PLATFORMS` langsung dibalas
`UNSUPPORTED` tanpa memanggil scraper. Default-nya Douyin dan RedNote mati,
tetapi kode adapternya tetap ada dan bisa diaktifkan lewat env.

Gagal: `{ "ok": false, "error": "INVALID_URL" }` dengan salah satu kode
`INVALID_URL`, `PRIVATE`, `BLOCKED`, `UNSUPPORTED`, `TOO_LARGE`, `BUSY`,
`RATE_LIMITED`, `INTERNAL`. Detail/stack trace scraper tidak diteruskan.

Hasil resolve disimpan di memori per `sourceUrl` yang sudah dinormalisasi
(tanpa parameter tracking) selama 5 menit, maksimal 50 entri dengan urutan
LRU. Rate limit tetap berlaku untuk setiap request, termasuk cache hit.

### `GET /api/thumb?token=...`

Proxy gambar untuk `thumbnail` dan `author.avatar`. Token memakai HMAC dan TTL
yang sama dengan token download. Hanya host CDN yang ada di allowlist platform
yang diterima; host yang resolve ke IP privat ditolak. Batas: timeout 10 detik,
maksimal 3 MB, hanya `Content-Type: image/*`, `Cache-Control: private,
max-age=600`, dan `X-Content-Type-Options: nosniff`. Referer dikirim sesuai
platform. Token thumbnail tidak bisa dipakai di `/api/download`.

### `GET /api/download?token=...`

Mengalirkan file dengan `Content-Disposition: attachment` dan nama file dari
judul (maksimal 80 karakter, karakter terlarang dan emoji dibuang, spasi
dirapikan). Nama dikirim sebagai `filename*` UTF-8 dengan fallback ASCII
`${platform}-${id}`. Untuk sumber berupa URL, response CDN di-pipe langsung ke
client (tidak dibuffer penuh, tidak disimpan ke disk). Batas ukuran
`MAX_DOWNLOAD_MB` ditegakkan dari `Content-Length` dan saat streaming.

### `GET /api/platforms`

Daftar platform beserta status aktifnya. Tidak memakai rate limit ketat.

```json
{
  "platforms": [
    { "id": "tiktok", "name": "TikTok", "enabled": true },
    { "id": "douyin", "name": "Douyin", "enabled": false }
  ]
}
```

## Metadata per platform

Tabel ini mencatat field yang benar-benar bisa dibaca dari respons scraper dan
dipetakan adapter. `✓` berarti tersedia; `—` berarti tidak ada sehingga API
mengirim `null`. Ukuran dari scraper ditandai terpisah; bila kosong, API
mencoba HEAD 3 detik ke CDN dan tetap `null` jika gagal.

| Platform | Judul/caption | Author/username | Avatar | Thumbnail | Durasi | Tanggal | Views | Likes | Komentar | Share | Musik | Resolusi | Ukuran (scraper) | Gambar |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TikTok | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ |
| Instagram | ✓ | ✓ | ✓ | ✓ | ✓ (video) | ✓ | ✓ (video) | ✓ | ✓ | — | — | ✓ | — | ✓ |
| X | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | ✓ | — | ✓ |
| Facebook | ✓ | ✓ | — | ✓ (foto) | — | ✓ | ✓ | ✓ | ✓ | — | — | — | — | ✓ |
| YouTube | ✓ | ✓ (nama) | — | ✓ | ✓ | — (uji) | ✓ | — | — | — | — | ✓ | ✓ | — |
| Douyin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ |
| RedNote | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | — | ✓ | ✓ (video) | ✓ |

Catatan audit:

- YouTube memakai respons player VISIONOS. Pada uji ini tidak ada `publishDate`,
  jadi `publishedAt` bernilai `null`; field tetap dipetakan bila respons
  menyediakannya. Like/komentar/share dan username tidak tersedia di respons
  player; `author.name` berisi nama channel.
- X memakai FxTwitter. `views` dan `replies` tersedia; `replies` dipetakan ke
  `stats.comments`. `retweets` tidak diisi ke `shares` karena bukan jumlah
  share yang sama. Thumbnail video diambil dari `thumbnail_url`; durasi dan
  dimensi dari metadata video; avatar dari `author.avatar_url`.
- Facebook menyediakan `publish_time`/`creation_time` dan
  `video_post_view_count`/`play_count` pada halaman yang diuji. `thumbnail`
  berasal dari `og:image`; video tanpa `og:image` mengirim `null`. Avatar dan
  share tidak tersedia dari halaman publik.
- Instagram menyediakan avatar dari `profile_pic_url`. Views dan durasi hanya
  diisi bila respons menyertakan `play_count`/`video_view_count` dan
  `video_duration`; untuk foto nilainya `null`. Caption dipakai sebagai `title`
  (baris pertama) dan `description` (lengkap).
- Douyin dan RedNote menyediakan avatar, musik (Douyin), serta statistik. Ukuran
  video RedNote hanya tersedia bila scraper mengirim `size`.

## Keamanan

- Token: `id.hmac` (HMAC-SHA256), TTL 10 menit, peta disimpan di memori.
  Client tidak bisa mengirim URL media sendiri.
- Input: hanya `https`, maksimal 500 karakter, host harus ada di allowlist
  per platform (termasuk `vm.tiktok.com`, `v.douyin.com`, `xhslink.com`,
  `fb.watch`, `youtu.be`).
- Redirect: diikuti manual maksimal 5 hop; setiap hop harus `https`, ada di
  allowlist, dan resolve ke IP publik.
- SSRF: host yang resolve ke IP privat/loopback/link-local ditolak, termasuk
  untuk CDN media dan proxy thumbnail.
- Thumbnail: allowlist CDN per platform, hanya `image/*`, batas 3 MB, timeout
  10 detik, `Cache-Control: private, max-age=600`, dan `nosniff`.
- Rate limit per IP: resolve 10/menit, download 5/menit.
- Konkurensi global maksimal 2; sisanya `BUSY`.
- Timeout: resolve 20 detik, download 60 detik.
- Mux ffmpeg (YouTube/IG) diserialisasi: hanya satu proses pada satu waktu.
- Log hanya berisi event, platform, status, durasi, dan `reason` singkat untuk
  error `INTERNAL` (misalnya `fetch_status_500`, `parse_error`), tanpa URL,
  cookie, atau token. Respons ke client tetap `INTERNAL`.

## Fallback pihak ketiga

TikTok diambil langsung dari halaman TikTok (`api-data` + cookie tamu), tanpa
layanan pihak ketiga. X/Twitter memakai `api.fxtwitter.com`. **Saat fallback
aktif, URL post X ikut dikirim ke layanan tersebut.** Set
`ALLOW_THIRD_PARTY_FALLBACK=false` untuk memblokirnya. Tanpa fallback, X akan
mengembalikan `UNSUPPORTED` karena scrapernya bergantung penuh pada FxTwitter.

## Batasan yang diketahui

- **YouTube** membutuhkan `ffmpeg` di `PATH` (sudah terpasang: 6.1.1).
  Resolve hanya mengambil metadata dan URL format, jadi cepat. Unduhan dan mux
  baru dilakukan saat `/api/download`: media diambil per potongan 2 MB memakai
  `Range` (unduhan penuh ditahan YouTube), lalu digabung dengan `ffmpeg`.
  Kualitas dibatasi maksimal 40 MB; video yang bahkan versi terkecilnya
  melebihi batas itu akan gagal resolve.
- **Douyin dan RedNote** nonaktif secara default di kode lewat
  `ENABLED_PLATFORMS`; deployment ini mengaktifkan keduanya di `.env`.
  Kode adapter tetap ada dan bisa dimatikan dengan menghapus id-nya dari env.
- **Instagram** memux audio memakai `ffmpeg` bila tersedia. Tanpa `ffmpeg`,
  `ig.downloadMedia` mengembalikan video tanpa audio (perilaku scraper).
- **TikTok** memakai halaman video versi mobile dan cookie tamu dari halaman
  tersebut. Cookie hanya disimpan di memori server dan dikirim saat mengambil
  media; client tidak pernah menerimanya. Jika TikTok memblokir IP server,
  resolve akan gagal meski tautannya valid.
- **RedNote** membaca `__INITIAL_STATE__` dari halaman explore/discovery;
  CDN media `rednotecdn.com` sudah masuk allowlist. Note yang dihapus atau
  dibatasi tetap bisa membalas `PRIVATE`.
- **Douyin** bergantung pada halaman share + cookie tamu `ttwid`. Link pendek
  `v.douyin.com` didukung. Dua bug hasil porting dari Go sudah diperbaiki:
  pemotongan `=` ganda di parser `_ROUTER_DATA` dan variabel `desktopUA`
  yang tidak pernah didefinisikan di RedNote.

## Smoke test

```bash
node scripts/smoke.mjs
```

Memanggil API lokal satu kali per platform (resolve + download item pertama).
Jika kena rate limit download, script menunggu jendela rate limit lalu
mencoba sekali lagi.

## Struktur

```
src/
  server.js            bootstrap, fetch guard, graceful shutdown
  app.js               route, token, streaming, error handling
  config.js            pembaca .env
  errors.js            kode error + pemetaan
  tokens.js            HMAC + TTL + peta memori
  metadata.js          sanitasi, normalisasi URL, proxy, nama file
  resolve-cache.js     cache LRU resolve 5 menit / 50 entri
  net.js               allowlist, cek IP privat, redirect aman
  limit.js             konkurensi global, mutex ffmpeg, timeout
  platforms.js         deteksi platform + allowlist domain
  fetch-guard.js       penegak ALLOW_THIRD_PARTY_FALLBACK
  adapters/            normalisasi output scraper per platform
  scrapers/            salinan acrape (logika tidak diubah)
scripts/smoke.mjs
ecosystem.config.cjs
```

## Catatan Caddy

```caddyfile
buzzle.dpdns.org {
	encode gzip zstd

	handle /api/* {
		reverse_proxy 127.0.0.1:4000
	}

	handle {
		reverse_proxy 127.0.0.1:3000
	}
}
```
