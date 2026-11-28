const STEPS = [
  {
    num: "01",
    pill: "MULAI DI SINI",
    title: "Tempel dan Cek",
    desc: "Salin link dari platform yang didukung, tempel di kolom atas, lalu tekan Cek.",
    accent: true,
  },
  {
    num: "02",
    pill: "PRATINJAU",
    title: "Putar dulu",
    desc: "Pratinjau video atau audio langsung di halaman sebelum disimpan.",
    accent: false,
  },
  {
    num: "03",
    pill: "SELESAI",
    title: "Unduh",
    desc: "Pilih format atau kualitas yang tersedia lalu simpan langsung ke perangkatmu.",
    accent: true,
  },
];

export default function HowItWorks() {
  return (
    <section className="steps" aria-labelledby="steps-heading" data-fade="">
      <h2 id="steps-heading" className="steps__title">
        Cara <span className="steps__accent">pakai</span>
      </h2>
      <p className="steps__intro">
        Tiga langkah singkat untuk cek, putar, dan simpan media tanpa login.
      </p>
      <ol className="timeline">
        {STEPS.map((step) => (
          <li key={step.num} className="timeline__item" data-fade="">
            <span
              className={
                step.accent ? "timeline__num timeline__num--accent" : "timeline__num"
              }
              aria-hidden="true"
            >
              {step.num}
            </span>
            <div className="timeline__content">
              <span className="timeline__pill">{step.pill}</span>
              <h3 className="timeline__name">{step.title}</h3>
              <p className="timeline__desc">{step.desc}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
