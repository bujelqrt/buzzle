# Aturan proyek: web Buzzle (Next.js)
- Bahasa: tulis laporan dalam Bahasa Indonesia, singkat.
- Ruang lingkup: hanya ubah app/ dan file frontend di folder ini. Jangan sentuh ~/buzzle-api, Caddy, atau pm2 selain restart buzzle-web setelah build sukses.
- Backup dulu: salin app/page.js dan app/globals.css (dan file lain yang diubah) ke *.bakNN sebelum mengedit.
- Uji di SALINAN dulu: salin proyek ke /tmp tanpa folder .next, jalankan `NEXT_PUBLIC_SITE_URL=https://buzzle.dpdns.org npm run build` di sana sampai sukses, baru terapkan ke folder asli, build ulang, lalu `pm2 restart buzzle-web`.
- DILARANG atribut style berupa string (style harus objek {{ }}); itu pernah membuat halaman crash. Utamakan class di globals.css. Akses field opsional pakai optional chaining.
- Gaya: palet --bg #141414, --card #1c1c1e, --border #2c2c30, --text #f2f2f3, --muted #9e9ea6, --accent #ff5a1f, --on-accent #ffffff, --ok #4ade80, --error #ff6b6b. Caveat (--font-display) khusus judul & label platform, Plus Jakarta Sans (--font-body / --font-meta) untuk body, tombol, deskripsi, dan teks teknis. Tanpa emoji, tanpa gradient atau glow.
- Dependensi: jangan tambah dependensi ke package.json tanpa izin.
- Bukti: jangan menyatakan selesai tanpa menampilkan hasil perintah verifikasi (grep, curl, build). Tampilan visual tidak bisa diuji tanpa browser; sebutkan itu dengan jujur.
- Terminal: tampilkan perintah sebelum menjalankannya; hindari rm -rf di luar folder ini atau /tmp.
