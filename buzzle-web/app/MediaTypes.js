"use client";

import { useRef } from "react";

const MEDIA_CARDS = [
  {
    id: "video",
    title: "Video & Reels",
    tag: "HD · TANPA LOGIN",
    desc: "TikTok, Instagram, YouTube, X, Facebook, Bilibili, Threads, Douyin, RedNote, dan SnackVideo.",
    icon: (
      <>
        <polygon points="23 7 16 12 23 17 23 7" />
        <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
      </>
    ),
  },
  {
    id: "audio",
    title: "Audio & Musik",
    tag: "MP3 · M4A · STREAM",
    desc: "SoundCloud dan trek audio yang bisa langsung diputar sebelum diunduh.",
    icon: (
      <>
        <path d="M9 18V5l12-2v13" />
        <circle cx="6" cy="18" r="3" />
        <circle cx="18" cy="16" r="3" />
      </>
    ),
  },
  {
    id: "file",
    title: "Foto & File",
    tag: "GALERI · DOKUMEN",
    desc: "Slide foto carousel dan tautan file langsung dari MediaFire.",
    icon: (
      <>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
      </>
    ),
  },
];

function clamp(val, max) {
  return Math.min(Math.max(val, 0), max);
}

function prefersReducedMotion() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function MediaCard({ card }) {
  const fillRef = useRef(null);
  const wipeRef = useRef(null);
  const pressRef = useRef({ pressed: false, radius: 0, x: 0, y: 0 });

  function getPoint(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = clamp(event.clientX - rect.left, rect.width);
    const y = clamp(event.clientY - rect.top, rect.height);
    const radius = Math.ceil(Math.hypot(rect.width, rect.height));
    return { x, y, radius };
  }

  function handlePointerDown(event) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const fill = fillRef.current;
    const wipe = wipeRef.current;
    if (!fill || !wipe) return;

    const { x, y, radius } = getPoint(event);
    const diameter = radius * 2;
    const dur = prefersReducedMotion() ? 75 : 300;
    pressRef.current = { pressed: true, radius, x, y };

    wipe.style.transition = "none";
    wipe.style.width = "0px";
    wipe.style.height = "0px";
    wipe.style.boxShadow = "none";

    fill.style.transition = "none";
    fill.style.visibility = "visible";
    fill.style.width = `${diameter}px`;
    fill.style.height = `${diameter}px`;
    fill.style.left = `${x}px`;
    fill.style.top = `${y}px`;
    fill.style.transform = "translate(-50%, -50%) scale(0)";

    void fill.offsetWidth;
    fill.style.transition = `transform ${dur}ms ease-out`;
    fill.style.transform = "translate(-50%, -50%) scale(1)";
  }

  function handleRelease(event, useLastPoint = false) {
    const state = pressRef.current;
    if (!state.pressed) return;
    state.pressed = false;

    const fill = fillRef.current;
    const wipe = wipeRef.current;
    if (!fill || !wipe) return;

    const pt = useLastPoint ? state : getPoint(event);
    const radius = pt.radius || state.radius;
    const diameter = radius * 2;
    const dur = prefersReducedMotion() ? 75 : 300;

    fill.style.transition = "none";
    fill.style.visibility = "hidden";
    fill.style.transform = "translate(-50%, -50%) scale(0)";

    wipe.style.transition = "none";
    wipe.style.width = `${diameter}px`;
    wipe.style.height = `${diameter}px`;
    wipe.style.left = `${pt.x}px`;
    wipe.style.top = `${pt.y}px`;
    wipe.style.boxShadow = `inset 0 0 0 ${radius}px currentColor`;

    void wipe.offsetWidth;
    wipe.style.transition = `box-shadow ${dur}ms ease-out`;
    wipe.style.boxShadow = "inset 0 0 0 0px currentColor";
  }

  function handleWipeEnd(event) {
    if (event.propertyName && event.propertyName !== "box-shadow") return;
    const wipe = wipeRef.current;
    if (!wipe || pressRef.current.pressed) return;
    wipe.style.transition = "none";
    wipe.style.width = "0px";
    wipe.style.height = "0px";
    wipe.style.boxShadow = "none";
  }

  return (
    <li
      className="mcard"
      data-fade=""
      onPointerDown={handlePointerDown}
      onPointerUp={(event) => handleRelease(event, false)}
      onPointerCancel={(event) => handleRelease(event, true)}
      onPointerLeave={(event) => handleRelease(event, false)}
    >
      <span className="mcard__ripple" aria-hidden="true">
        <span ref={fillRef} className="mcard__fill" />
        <span
          ref={wipeRef}
          className="mcard__wipe"
          onTransitionEnd={handleWipeEnd}
          onTransitionCancel={handleWipeEnd}
        />
      </span>
      <svg
        className="mcard__icon"
        viewBox="0 0 24 24"
        width="28"
        height="28"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        {card.icon}
      </svg>
      <h3 className="mcard__title">{card.title}</h3>
      <span className="mcard__tag">{card.tag}</span>
      <p className="mcard__desc">{card.desc}</p>
    </li>
  );
}

export default function MediaTypes() {
  return (
    <section className="mtypes" aria-labelledby="mtypes-heading" data-fade="">
      <h2 id="mtypes-heading" className="mtypes__title">
        Yang bisa <span className="mtypes__accent">disimpan</span>
      </h2>
      <p className="mtypes__intro">
        Satu kolom link untuk berbagai format media dari platform favoritmu.
      </p>
      <ul className="mtypes__list">
        {MEDIA_CARDS.map((card) => (
          <MediaCard key={card.id} card={card} />
        ))}
      </ul>
    </section>
  );
}
