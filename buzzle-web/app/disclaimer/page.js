const contactEmail = (process.env.NEXT_PUBLIC_CONTACT_EMAIL || "").trim();

export const metadata = {
  title: "Disclaimer - Buzzle",
  description:
    "Ketentuan penggunaan, batasan tanggung jawab, dan informasi data Buzzle.",
  alternates: {
    canonical: "/disclaimer",
  },
};

export default function DisclaimerPage() {
  return (
    <main className="wrap legal">
      <h1>Disclaimer</h1>

      <h2>Penggunaan</h2>
      <p>
        Buzzle hanya untuk konten milik sendiri atau konten yang sudah kamu
        dapatkan izinnya dari pemilik. Kamu bertanggung jawab penuh atas cara
        kamu menggunakan layanan ini dan wajib mematuhi hak cipta serta
        ketentuan layanan platform asal.
      </p>

      <h2>Tidak berafiliasi</h2>
      <p>
        Situs ini tidak berafiliasi dengan TikTok, Instagram, Threads, X,
        Facebook, YouTube, SoundCloud, MediaFire, Bilibili, Douyin, RedNote,
        atau SnackVideo. Semua merek dagang milik pemiliknya masing-masing.
      </p>

      <h2>Layanan pihak ketiga</h2>
      <p>
        Sebagian link dapat diproses lewat layanan pihak ketiga untuk
        mengambil informasi media.
      </p>

      <h2>Data</h2>
      <p>
        File media tidak disimpan permanen di server. Unduhan di-<em>stream</em>{" "}
        langsung ke perangkatmu. Untuk YouTube, Instagram, dan Bilibili yang
        perlu menggabungkan video dengan audio, file sementara dibuat di folder
        temporer sistem lalu dihapus setelah selesai.
      </p>
      <p>
        Token akses dan cache hasil pencarian hanya disimpan di memori server
        dan otomatis kedaluwarsa. Log server mencatat jenis kejadian
        (resolve, thumb, download), platform, status, durasi, dan alasan
        kesalahan internal. Log tidak mencatat URL lengkap, cookie, atau
        token.
      </p>

      <h2>Takedown</h2>
      <p>
        Pemilik hak cipta dapat meminta penghapusan konten melalui kontak
        resmi.
        {contactEmail ? (
          <>
            {" "}
            Hubungi:{" "}
            <a href={`mailto:${contactEmail}`}>{contactEmail}</a>
          </>
        ) : null}
      </p>

      <h2>Tanpa jaminan</h2>
      <p>
        Layanan disediakan apa adanya, tanpa jaminan apa pun, dan dapat
        berhenti sewaktu-waktu tanpa pemberitahuan.
      </p>

      <p className="legal__back">
        <a href="/">Kembali ke beranda</a>
      </p>
    </main>
  );
}
