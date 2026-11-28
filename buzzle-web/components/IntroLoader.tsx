"use client";

import { useEffect, useState } from "react";
import styles from "./IntroLoader.module.css";

const SESSION_KEY = "buzzle_intro_seen";
const SWEEP_DURATION_MS = 1800;
const HOLD_DURATION_MS = 300;
const EXIT_DURATION_MS = 500;
const REDUCED_HOLD_MS = 250;
const REDUCED_EXIT_MS = 300;

interface BuzzleLogoProps {
  variant: "muted" | "brand";
}

function BuzzleLogo({ variant }: BuzzleLogoProps) {
  const isBrand = variant === "brand";
  const bubbleColor = isBrand ? "#FF5A1F" : "#8A8A8A";
  const textColor = isBrand ? "#FFFFFF" : "#141414";

  return (
    <svg
      className={styles.logoSvg}
      viewBox="0 0 228 56"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M 15 2 H 204 C 217 2 225 8 225 16 C 225 22 222 26 218 28 C 223 30 226 35 226 41 C 226 49 218 54 204 54 H 4 C 1.5 54 1.5 52 3.5 50.5 C 7 48 10 46 10 42 V 7 A 5 5 0 0 1 15 2 Z"
        fill={bubbleColor}
      />
      <g
        fill="none"
        stroke={textColor}
        strokeWidth="7.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* B */}
        <path d="M 24 14 V 42 M 24 14 H 35.5 C 41.5 14 44 17 44 21 C 44 24.8 41 27.5 35.5 27.5 H 24 M 24 27.5 H 36.5 C 42.8 27.5 45.5 30.5 45.5 34.8 C 45.5 39.2 42.5 42 36 42 H 24" />
        {/* U */}
        <path d="M 58 14 V 31.5 C 58 38.2 62.2 42 68.2 42 C 74.2 42 78.5 38.2 78.5 31.5 V 14" />
        {/* Z */}
        <path d="M 91 14 H 111.5 L 91 42 H 111.5" />
        {/* Z */}
        <path d="M 124 14 H 144.5 L 124 42 H 144.5" />
        {/* L */}
        <path d="M 157 14 V 42 H 172.5" />
        {/* E */}
        <path d="M 202.5 14 H 185 V 42 H 202.5 M 185 28 H 199.5" />
      </g>
    </svg>
  );
}

type LoaderPhase = "active" | "exiting" | "done";

export default function IntroLoader() {
  // Default "active" di SSR & render awal klien untuk mencegah flash konten & hydration mismatch.
  const [phase, setPhase] = useState<LoaderPhase>("active");

  useEffect(() => {
    let alreadySeen = false;
    try {
      alreadySeen = window.sessionStorage.getItem(SESSION_KEY) === "1";
    } catch {
      alreadySeen = false;
    }

    if (alreadySeen) {
      setPhase("done");
      return undefined;
    }

    try {
      window.sessionStorage.setItem(SESSION_KEY, "1");
    } catch {
      /* abaikan bila storage dibatasi */
    }

    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";

    const unlockScroll = () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
    };

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const exitStartMs = reducedMotion ? REDUCED_HOLD_MS : SWEEP_DURATION_MS + HOLD_DURATION_MS;
    const exitDurationMs = reducedMotion ? REDUCED_EXIT_MS : EXIT_DURATION_MS;

    const exitTimer = window.setTimeout(() => {
      setPhase("exiting");
    }, exitStartMs);

    const doneTimer = window.setTimeout(() => {
      unlockScroll();
      setPhase("done");
    }, exitStartMs + exitDurationMs);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
      unlockScroll();
    };
  }, []);

  if (phase === "done") return null;

  return (
    <div
      className={
        phase === "exiting"
          ? `${styles.overlay} ${styles.overlayExit}`
          : styles.overlay
      }
      role="status"
      aria-label="Memuat Buzzle"
      aria-live="polite"
    >
      <div className={styles.logoStage}>
        <div className={styles.logoLayer}>
          <BuzzleLogo variant="muted" />
        </div>
        <div className={`${styles.logoLayer} ${styles.logoSweep}`}>
          <BuzzleLogo variant="brand" />
        </div>
      </div>
    </div>
  );
}
