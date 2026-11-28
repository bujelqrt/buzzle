import { LostMascot } from "../components/ReadingMascot";

export default function NotFound() {
  return (
    <>
      <main className="wrap notfound">
        <div className="notfound__card">
          <LostMascot />
          <p className="notfound__code">404</p>
          <h1 className="notfound__title">Halaman tidak ditemukan.</h1>
          <p className="notfound__desc">
            Tautan yang kamu buka tidak ada atau sudah dipindahkan. Kembali ke beranda untuk
            menempel link media.
          </p>
          <a href="/" className="btn btn--primary notfound__btn">
            Kembali ke beranda
          </a>
        </div>
      </main>

      <footer>
        <p>
          Gunakan hanya untuk konten milikmu atau yang kamu punya izinnya. Sebagian link
          diproses lewat layanan pihak ketiga.{" "}
          <a className="footer__link" href="/disclaimer">
            Disclaimer
          </a>
        </p>
      </footer>
    </>
  );
}
