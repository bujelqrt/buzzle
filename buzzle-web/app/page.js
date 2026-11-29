"use client";

import { useEffect, useRef, useState } from "react";
import HowItWorks from "./HowItWorks";
import MediaTypes from "./MediaTypes";
import PlatformGrid from "./PlatformGrid";
import ReadingMascot, { HappyMascot } from "../components/ReadingMascot";
import ScrollFadeUp from "../components/ScrollFadeUp";
import { getTurnstileToken, revealTurnstileIfPending, solvePow } from "../lib/guard";

const EXPIRY_MS = 10 * 60 * 1000;
const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";

const MESSAGES = {
  INVALID_URL: "Link tidak valid. Pastikan diawali https:// dan berasal dari platform yang didukung.",
  PRIVATE: "Konten ini privat, dibatasi, atau sudah dihapus.",
  BLOCKED: "Permintaan ditolak. Coba muat ulang halaman lalu coba lagi.",
  UNSUPPORTED: "Platform ini belum didukung.",
  TOO_LARGE: "File melebihi batas ukuran yang diizinkan.",
  BUSY: "Server sedang sibuk. Coba lagi beberapa saat lagi.",
  RATE_LIMITED: "Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.",
  INTERNAL: "Terjadi kesalahan di server. Coba lagi.",
};

const TYPE_LABEL = {
  video: "Video",
  audio: "Audio",
  image: "Gambar",
  file: "File",
};
const PLATFORM_LABEL = {
  tiktok: "TikTok",
  instagram: "Instagram",
  threads: "Threads",
  x: "X",
  facebook: "Facebook",
  youtube: "YouTube",
  soundcloud: "SoundCloud",
  mediafire: "MediaFire",
  bilibili: "Bilibili",
  douyin: "Douyin",
  rednote: "RedNote",
  snackvideo: "SnackVideo",
};

function formatDuration(seconds) {
  const total = Math.round(Number(seconds) || 0);
  if (total <= 0) return "";
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function formatSize(bytes) {
  const value = Number(bytes) || 0;
  if (value <= 0) return "ukuran tidak diketahui";
  if (value >= 1024 * 1024) {
    return `${(value / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
  }
  return `${(value / 1024).toFixed(1).replace(".", ",")} KB`;
}

function formatNumberIndonesia(num) {
  if (num === null || num === undefined || isNaN(num)) return "";
  const n = Number(num);
  if (n >= 1000000) {
    return `${(n / 1000000).toFixed(1).replace(".", ",")} M`;
  }
  if (n >= 1000) {
    return `${(n / 1000).toFixed(1).replace(".", ",")} rb`;
  }
  return String(n);
}

function relativeDate(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  const now = new Date();
  const diffMs = now - date;
  if (!Number.isFinite(diffMs) || diffMs < 3600000) return "baru saja";

  const diffHours = Math.floor(diffMs / 3600000);
  if (diffHours < 24) return `${diffHours} jam lalu`;

  const diffDays = Math.floor(diffMs / 86400000);
  if (diffDays < 30) return `${diffDays} hari lalu`;
  if (diffDays < 365) return `${Math.floor(diffDays / 30)} bulan lalu`;

  return `${Math.floor(diffDays / 365)} tahun lalu`;
}

function getInitials(name) {
  if (!name) return "";
  return name
    .split(" ")
    .map((n) => n[0].toUpperCase())
    .join("");
}

function getAuthorDisplay(author) {
  if (!author) return "Penulis tidak diketahui";
  if (author.name) return author.name;
  if (author.username) return author.username;
  return getInitials(author.name);
}

function normalizeLink(raw) {
  const link = String(raw || "").trim();
  if (!link) return "";
  if (/^https?:\/\//i.test(link)) return link;
  if (!/\s/.test(link) && link.includes(".")) return "https://" + link;
  return link;
}

function itemKeyOf(item, index) {
  return `${item.type}-${item.ext}-${index}`;
}

const GROUP_ORDER = ["video", "audio", "image", "file"];
const GROUP_ICON = { video: "video", audio: "music", image: "image", file: "file" };

function groupItems(list) {
  const map = new Map();
  list.forEach((item, index) => {
    const type = String(item?.type || "file").toLowerCase();
    if (!map.has(type)) map.set(type, []);
    map.get(type).push({ item, index });
  });
  const orderedTypes = [
    ...GROUP_ORDER.filter((t) => map.has(t)),
    ...Array.from(map.keys()).filter((t) => !GROUP_ORDER.includes(t)),
  ];
  return orderedTypes.map((type) => ({
    type,
    label: TYPE_LABEL[type] || type,
    icon: GROUP_ICON[type] || "file",
    entries: map.get(type),
  }));
}

function pillLabelOf(item, groupIndex, groupTotal) {
  const q = item?.quality ? String(item.quality).trim() : "";
  if (q && q.toLowerCase() !== "original") return q;
  if (item?.type === "audio") return groupTotal > 1 ? `Musik ${groupIndex + 1}` : "Musik";
  if (item?.type === "image") return groupTotal > 1 ? `Foto ${groupIndex + 1}` : "Foto";
  if (item?.type === "file") return groupTotal > 1 ? `File ${groupIndex + 1}` : "File";
  return groupTotal > 1 ? `Video ${groupIndex + 1}` : "Asli";
}

const ICON_PATHS = {
  eye: <><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></>,
  heart: <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>,
  comment: <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>,
  repeat: <><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></>,
  play: <polygon points="5 3 19 12 5 21 5 3"/>,
  download: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></>,
  copy: <><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></>,
  music: <><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></>,
  clock: <><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></>,
  calendar: <><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></>,
  close: <><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></>,
  paste: <><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></>,
  check: <polyline points="20 6 9 17 4 12"/>,
  alert: <><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></>,
  video: <><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></>,
  image: <><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></>,
  file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></>,
  chevron: <polyline points="6 9 12 15 18 9"/>,
};
function Icon({ name, size = 18 }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {ICON_PATHS[name]}
    </svg>
  );
}

export default function Home() {
  const [url, setUrl] = useState("");
  const [platforms, setPlatforms] = useState([]);
  const [phase, setPhase] = useState("idle");
  const [result, setResult] = useState(null);
  const [message, setMessage] = useState("");
  const [expired, setExpired] = useState(false);
  const [expiresAt, setExpiresAt] = useState(0);
  const [downloadAttempted, setDownloadAttempted] = useState(false);
  const [playingKey, setPlayingKey] = useState(null);
  const [previewError, setPreviewError] = useState(null);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [captionTruncated, setCaptionTruncated] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [copiedTitle, setCopiedTitle] = useState(false);
  const copyTimerRef = useRef(null);
  const inputRef = useRef(null);
  const videoRef = useRef(null);
  const captionRef = useRef(null);
  const sessionRef = useRef({
    token: "",
    readyAt: 0,
    expiresAt: 0,
    powDifficulty: 12,
    verified: false,
  });
  const sessionPromiseRef = useRef(null);

  function refreshSession({ allowInteractive = false } = {}) {
    if (typeof navigator !== "undefined" && navigator.webdriver) return Promise.resolve("");
    if (allowInteractive) revealTurnstileIfPending();
    if (sessionPromiseRef.current) return sessionPromiseRef.current;

    const job = (async () => {
      try {
        let res;
        if (TURNSTILE_SITE_KEY) {
          const tsToken = await getTurnstileToken(TURNSTILE_SITE_KEY, "resolve", {
            allowInteractive,
          });
          if (!tsToken) return "";
          res = await fetch("/api/session", {
            method: "POST",
            cache: "no-store",
            credentials: "same-origin",
            headers: { "X-Turnstile-Token": tsToken },
          });
        } else {
          res = await fetch("/api/session", {
            cache: "no-store",
            credentials: "same-origin",
          });
        }
        if (!res.ok) return "";
        const data = await res.json().catch(() => null);
        if (!data?.ok || !data.token) return "";
        const now = Date.now();
        sessionRef.current = {
          token: data.token,
          readyAt: now + (Number(data.minDwellMs) || 0),
          expiresAt: now + (Number(data.ttlMs) || 240_000) - 10_000,
          powDifficulty: Number(data.pow?.difficulty) || 12,
          verified: Boolean(data.verified),
        };
        return data.token;
      } catch {
        return "";
      } finally {
        if (sessionPromiseRef.current === job) sessionPromiseRef.current = null;
      }
    })();

    sessionPromiseRef.current = job;
    return job;
  }

  function stopPreview() {
    const node = videoRef.current;
    if (node) {
      node.pause();
      node.removeAttribute("src");
      node.load();
    }
    videoRef.current = null;
    setPlayingKey(null);
    setPreviewError(null);
  }

  function togglePreview(key) {
    if (playingKey === key) {
      stopPreview();
      return;
    }
    stopPreview();
    setPreviewError(null);
    setPlayingKey(key);
  }

  useEffect(() => {
    let cancelled = false;
    fetch("/api/platforms")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!cancelled && Array.isArray(data?.platforms)) setPlatforms(data.platforms);
      })
      .catch(() => {});
    refreshSession({ allowInteractive: false });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const node = captionRef.current;
    setCaptionTruncated(false);
    setCaptionExpanded(false);
    setCopiedTitle(false);
    if (!node) return undefined;
    const measure = () => setCaptionTruncated(node.scrollHeight > node.clientHeight + 1);
    measure();
    document.fonts?.ready.then(measure).catch(() => {});
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [result]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  async function handleCopyCaption(text) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTitle(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedTitle(false), 1500);
    } catch {
      /* clipboard ditolak browser */
    }
  }

  useEffect(() => {
    if (!expiresAt) return undefined;
    const check = () => setExpired(Date.now() >= expiresAt);
    check();
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);

  async function runCheck() {
    if (phase === "loading") return;
    stopPreview();
    const link = normalizeLink(url);
    if (!link) {
      setPhase("error");
      setMessage("Tempel link dulu, lalu tekan Cek.");
      inputRef.current?.focus();
      return;
    }

    setPhase("loading");
    setMessage("Memproses…");
    setResult(null);
    setExpiresAt(0);
    setExpired(false);
    setDownloadAttempted(false);

    try {
      let sess = sessionRef.current;
      if (!sess.token || Date.now() >= sess.expiresAt) {
        await refreshSession({ allowInteractive: true });
        sess = sessionRef.current;
      }
      const activeSession = sess.token;
      const powDifficulty = sess.powDifficulty || 12;
      const isVerified = Boolean(sess.verified);
      const waitMs = Math.max(0, Math.min(1500, sess.readyAt - Date.now()));
      sessionRef.current = { token: "", readyAt: 0, expiresAt: 0, powDifficulty: 12, verified: false };

      if (!activeSession) {
        setPhase("error");
        setMessage(MESSAGES.BLOCKED);
        return;
      }

      const [proof, turnstileToken] = await Promise.all([
        solvePow(activeSession, link, powDifficulty),
        TURNSTILE_SITE_KEY && !isVerified
          ? getTurnstileToken(TURNSTILE_SITE_KEY, "resolve", { allowInteractive: true })
          : Promise.resolve(""),
        waitMs > 0 ? new Promise((r) => setTimeout(r, waitMs)) : Promise.resolve(),
      ]);

      if (!proof || (TURNSTILE_SITE_KEY && !isVerified && !turnstileToken)) {
        refreshSession({ allowInteractive: false });
        setPhase("error");
        setMessage(MESSAGES.BLOCKED);
        return;
      }

      const headers = {
        "Content-Type": "application/json",
        "X-Buzzle-Session": activeSession,
        "X-Buzzle-Proof": proof,
      };
      if (turnstileToken) headers["X-Turnstile-Token"] = turnstileToken;

      const response = await fetch("/api/resolve", {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: JSON.stringify({ url: link }),
      });
      refreshSession({ allowInteractive: false });
      const data = await response.json().catch(() => null);

      if (!response.ok || !data?.ok) {
        const code = data?.error && MESSAGES[data.error] ? data.error : "INTERNAL";
        setPhase("error");
        setMessage(MESSAGES[code]);
        return;
      }
      if (!Array.isArray(data.items) || data.items.length === 0) {
        setPhase("error");
        setMessage(MESSAGES.PRIVATE);
        return;
      }

      setResult(data);
      setThumbFailed(false);
      setAvatarFailed(false);
      setExpiresAt(Date.now() + EXPIRY_MS);
      setPhase("success");
      setMessage("Link berhasil diperiksa. Pilih item untuk diunduh.");
    } catch {
      setPhase("error");
      setMessage(MESSAGES.INTERNAL);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    runCheck();
  }

  async function handlePaste() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setMessage("Clipboard kosong.");
        return;
      }
      setUrl(text.trim());
      setMessage("Link ditempel dari clipboard.");
      inputRef.current?.focus();
    } catch {
      setMessage("Clipboard tidak bisa dibaca. Tempel link secara manual.");
      inputRef.current?.focus();
    }
  }

  function handleDownload() {
    // Unduhan langsung lewat <a href="/api/download?token=..."> (1 klik = 1 request,
    // langsung memunculkan progress bar bawaan browser tanpa menahan file besar di RAM).
    setDownloadAttempted(true);
  }

  function handleClear() {
    stopPreview();
    setUrl("");
    setMessage("");
    setResult(null);
    setPhase("idle");
    setThumbFailed(false);
    setAvatarFailed(false);
    setExpired(false);
    setExpiresAt(0);
    setDownloadAttempted(false);
    inputRef.current?.focus();
  }

  const loading = phase === "loading";
  const statusClass =
    phase === "error"
      ? "status status--error"
      : phase === "success"
        ? "status status--ok"
        : "status";
  const statusIcon = phase === "error" ? "alert" : phase === "success" ? "check" : null;

  const items = result && Array.isArray(result.items) ? result.items : [];
  const itemGroups = groupItems(items);
  const authorName = getAuthorDisplay(result?.author);
  const authorUsername = result?.author?.username || "";
  const showAuthorHandle =
    Boolean(authorUsername) && authorUsername.toLowerCase() !== authorName.toLowerCase();
  const avatarInitials = getInitials(authorName).slice(0, 2) || "?";
  const playableIndex = items.findIndex((item) => {
    if (!item.streamToken) return false;
    if (result?.postType === "audio") return item.type === "audio";
    return item.type === "video";
  });
  const playingItem =
    playingKey === null
      ? null
      : items.find((item, index) => itemKeyOf(item, index) === playingKey) || null;
  const fullCaption = result?.description || result?.title || "";
  const hasMoreCaption = Boolean(
    fullCaption &&
      (fullCaption.length > 140 ||
        fullCaption.includes("\n") ||
        captionTruncated ||
        (result?.description && result?.title && result.description !== result.title))
  );

  return (
    <>
      <main className="wrap">
        <header className="hero buzzle-enter buzzle-enter--1">
          <h1>Halo!</h1>
          <p className="intro">
            Tempel link media, lalu unduh videonya. Tanpa akun, tanpa memasang aplikasi.
          </p>
        </header>

        <form className="buzzle-enter buzzle-enter--2" onSubmit={handleSubmit} aria-busy={loading} noValidate>
          <div className="field">
            <div className="field__label">
              <label htmlFor="media-url">Link media</label>
              {(url || result) && (
                <button type="button" className="btn btn--ghost btn--clear" onClick={handleClear}>
                  <Icon name="close" size={15} />
                  <span>Bersihkan</span>
                </button>
              )}
            </div>
            <div className="input-wrap">
              <input
                ref={inputRef}
                id="media-url"
                name="url"
                type="text"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="https://www.tiktok.com/..."
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                disabled={loading}
              />
              <button
                type="button"
                className="btn btn--icon btn--ghost input-wrap__btn"
                onClick={handlePaste}
                disabled={loading}
                aria-label="Tempel"
              >
                <Icon name="paste" size={18} />
              </button>
            </div>
          </div>
          <button type="submit" className="btn btn--primary btn--wide" disabled={loading}>
            {loading ? "Memproses…" : "Cek"}
          </button>
        </form>

        <a
          href="/api/feed"
          style={{ display: "none" }}
          aria-hidden="true"
          tabIndex={-1}
          rel="nofollow"
        >
          feed
        </a>

        <p
          className={`${statusClass} buzzle-enter buzzle-enter--3${loading || (phase === "success" && result) ? " sr-only" : ""}`}
          role={phase === "error" ? "alert" : "status"}
          aria-live={phase === "error" ? "assertive" : "polite"}
        >
          {statusIcon && <Icon name={statusIcon} size={16} />}
          <span>{message || "Belum ada hasil. Tempel link, lalu tekan Cek."}</span>
        </p>

        {loading && (
          <div className="loading-card" aria-live="polite">
            <ReadingMascot />
            <div className="loading-card__text">
              <p className="loading-card__title">Membaca link…</p>
              <p className="loading-card__sub">Mengambil info media, tunggu sebentar.</p>
            </div>
          </div>
        )}

        {phase === "success" && result && (
          <div className="success-card">
            <HappyMascot />
            <div className="loading-card__text">
              <p className="loading-card__title">Siap diunduh!</p>
              <p className="loading-card__sub">
                {items.length} pilihan tersedia di bawah.
              </p>
            </div>
          </div>
        )}

        {phase === "success" && result && (
          <div className="result-stack" aria-label="Hasil pemeriksaan">
            <section
              className={playingItem ? "result result--playing" : "result"}
              aria-label="Preview dan info media"
            >
              <div className="media">
              {playingItem ? (
                <div className="media__player">
                  {previewError === playingKey ? (
                    <div className="media__error">
                      <p className="preview__msg">
                        <Icon name="alert" size={16} />
                        <span>Preview tidak tersedia, coba Cek ulang atau Download langsung</span>
                      </p>
                      <div className="preview__actions">
                        <button
                          type="button"
                          className="btn btn--ghost"
                          onClick={runCheck}
                          disabled={loading}
                        >
                          Cek ulang
                        </button>
                        <button type="button" className="btn btn--ghost" onClick={stopPreview}>
                          Tutup
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {playingItem.type === "audio" ? (
                        <div className="media__audio-wrap">
                          {result.thumbnail && !thumbFailed ? (
                            <img
                              className="media__img"
                              src={result.thumbnail}
                              alt={result.title ? `Thumbnail: ${result.title}` : ""}
                              loading="lazy"
                              onError={() => setThumbFailed(true)}
                            />
                          ) : (
                            <div className="media__empty" aria-hidden="true">
                              <Icon name="music" size={30} />
                            </div>
                          )}
                          <div className="media__audio-bar">
                            <audio
                              ref={videoRef}
                              className="media__audio"
                              controls
                              autoPlay
                              preload="metadata"
                              src={`/api/stream?token=${encodeURIComponent(playingItem.streamToken)}`}
                              onError={() => setPreviewError(playingKey)}
                            />
                          </div>
                        </div>
                      ) : (
                        <video
                          ref={videoRef}
                          className="media__video"
                          controls
                          playsInline
                          preload="metadata"
                          src={`/api/stream?token=${encodeURIComponent(playingItem.streamToken)}`}
                          onError={() => setPreviewError(playingKey)}
                        />
                      )}
                      <button
                        type="button"
                        className="media__close"
                        onClick={stopPreview}
                        aria-label="Tutup"
                      >
                        <Icon name="close" size={18} />
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div className="media__frame">
                  {result.thumbnail && !thumbFailed ? (
                    <img
                      className="media__img"
                      src={result.thumbnail}
                      alt={result.title ? `Thumbnail: ${result.title}` : ""}
                      loading="lazy"
                      onError={() => setThumbFailed(true)}
                    />
                  ) : (
                    <div className="media__empty" aria-hidden="true">
                      {playableIndex < 0 && (
                        <Icon
                          name={
                            result.postType === "audio"
                              ? "music"
                              : result.postType === "file"
                                ? "file"
                                : "video"
                          }
                          size={30}
                        />
                      )}
                    </div>
                  )}
                  <div className="media__badges">
                    <span className="badge">
                      {PLATFORM_LABEL[result.platform.toLowerCase()] || result.platform || ""}
                    </span>
                    <span className="badge">
                      {TYPE_LABEL[result.postType] || result.postType || ""}
                    </span>
                  </div>
                  {formatDuration(result.duration) && (
                    <span className="media__duration">
                      <Icon name="clock" size={13} />
                      {formatDuration(result.duration)}
                    </span>
                  )}
                  {playableIndex >= 0 && (
                    <button
                      type="button"
                      className="media__play"
                      onClick={() =>
                        togglePreview(itemKeyOf(items[playableIndex], playableIndex))
                      }
                      aria-label="Putar"
                    >
                      <Icon name="play" size={26} />
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="result__body">
              <div className="author__wrap">
                {result.author?.avatar && !avatarFailed ? (
                  <img
                    className="author__avatar"
                    src={result.author.avatar}
                    alt=""
                    width={40}
                    height={40}
                    loading="lazy"
                    onError={() => setAvatarFailed(true)}
                  />
                ) : (
                  <span className="author__avatar author__avatar--fallback" aria-hidden="true">
                    {avatarInitials}
                  </span>
                )}
                <span className="author__info">
                  <span className="author__name">{authorName}</span>
                  {showAuthorHandle && (
                    <span className="author__handle">{"@" + authorUsername}</span>
                  )}
                </span>
              </div>

              <h2 ref={captionRef} className="result__caption" title={fullCaption}>
                {result.title || "Tanpa judul"}
              </h2>

              {fullCaption && (
                <div className="title-actions">
                  {hasMoreCaption && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--collapse"
                      aria-expanded={captionExpanded}
                      aria-controls="caption-panel"
                      onClick={() => setCaptionExpanded((prev) => !prev)}
                    >
                      <span>{captionExpanded ? "Tutup deskripsi" : "Selengkapnya"}</span>
                      <span
                        className={
                          captionExpanded ? "collapse__chev collapse__chev--open" : "collapse__chev"
                        }
                      >
                        <Icon name="chevron" size={15} />
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--ghost btn--icon btn--icon-sm"
                    aria-label={copiedTitle ? "Teks tersalin" : "Salin teks"}
                    onClick={() => handleCopyCaption(fullCaption)}
                  >
                    <Icon name={copiedTitle ? "check" : "copy"} size={15} />
                  </button>
                </div>
              )}

              {hasMoreCaption && (
                <div
                  id="caption-panel"
                  className={
                    captionExpanded ? "caption-panel caption-panel--open" : "caption-panel"
                  }
                  aria-hidden={!captionExpanded}
                >
                  <div className="caption-panel__inner">
                    <p className="caption-panel__text">{fullCaption}</p>
                  </div>
                </div>
              )}

              {result.tags && result.tags.length > 0 && (
                <div className="hashtags">
                  {result.tags.slice(0, 8).map((tag, i) => (
                    <span key={i} className="hashtag">
                      #{tag}
                    </span>
                  ))}
                  {result.tags.length > 8 && (
                    <span className="hashtag">+{result.tags.length - 8} lagi</span>
                  )}
                </div>
              )}

              {result.stats && (
                <div className="result__stats">
                  <div className="stats__row">
                    {result.stats?.views && (
                      <span className="stats__item">
                        <Icon name="eye" size={15} />
                        {formatNumberIndonesia(result.stats?.views)} views
                      </span>
                    )}
                    {result.stats?.likes && (
                      <span className="stats__item">
                        <Icon name="heart" size={15} />
                        {formatNumberIndonesia(result.stats?.likes)} suka
                      </span>
                    )}
                    {result.stats?.comments && (
                      <span className="stats__item">
                        <Icon name="comment" size={15} />
                        {formatNumberIndonesia(result.stats?.comments)} komentar
                      </span>
                    )}
                    {result.stats?.shares && (
                      <span className="stats__item">
                        <Icon name="repeat" size={15} />
                        {formatNumberIndonesia(result.stats?.shares)} dibagikan
                      </span>
                    )}
                  </div>
                </div>
              )}

              {(result.publishedAt || result.music) && (
                <div className="meta-row">
                  {result.publishedAt && (
                    <span className="meta-row__item meta-row__item--date" title={result.publishedAt}>
                      <Icon name="calendar" size={14} />
                      <span className="meta-row__text">
                        Terbit {relativeDate(result.publishedAt)}
                      </span>
                    </span>
                  )}
                  {result.music && (
                    <span
                      className="meta-row__item meta-row__item--music"
                      title={[result.music?.title, result.music?.author].filter(Boolean).join(" · ")}
                    >
                      <Icon name="music" size={14} />
                      <span className="meta-row__text">
                        Musik: {result.music?.title}
                        {result.music?.author ? " · " + result.music?.author : ""}
                      </span>
                    </span>
                  )}
                </div>
              )}
            </div>
          </section>

          {itemGroups.map((group) => (
            <section className="item-group" key={group.type} aria-label={group.label}>
              <div className="item-group__head">
                <Icon name={group.icon} size={15} />
                <span>{group.label}</span>
              </div>
              <ul className="item-group__list">
                {group.entries.map(({ item, index }, groupIndex) => {
                  const itemKey = itemKeyOf(item, index);
                  const isPlaying = playingKey === itemKey;
                  const metaText = [
                    item.ext ? String(item.ext).toUpperCase() : null,
                    item.width && item.height ? `${item.width}×${item.height}` : null,
                    Number(item.size) > 0 ? formatSize(item.size) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <li className="item-row" key={itemKey}>
                      <div className="item-row__left">
                        <span className="item-row__pill">
                          {pillLabelOf(item, groupIndex, group.entries.length)}
                        </span>
                        {metaText && <span className="item-row__meta">{metaText}</span>}
                        {group.type === "video" &&
                          groupIndex === 0 &&
                          group.entries.length > 1 && (
                            <span className="item__badge">Disarankan</span>
                          )}
                      </div>
                      <div className="item__actions">
                        {item?.streamToken && (
                          <button
                            type="button"
                            className="btn btn--ghost"
                            aria-expanded={isPlaying}
                            onClick={() => togglePreview(itemKey)}
                          >
                            <Icon name={isPlaying ? "close" : "play"} size={16} />
                            {isPlaying ? "Tutup" : "Putar"}
                          </button>
                        )}
                        {expired ? (
                          <span className="item__off">kedaluwarsa</span>
                        ) : (
                          <a
                            href={`/api/download?token=${encodeURIComponent(item.token)}`}
                            className="btn btn--primary download"
                            onClick={handleDownload}
                          >
                            <Icon name="download" size={16} />
                            Download
                          </a>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          {expired && (
            <div className="notice notice--card">
              <p>Token unduhan sudah kedaluwarsa. Cek ulang untuk mendapat token baru.</p>
              <button
                type="button"
                className="btn btn--primary"
                onClick={runCheck}
                disabled={loading}
              >
                Cek ulang
              </button>
            </div>
          )}

          {!expired && downloadAttempted && (
            <div className="notice notice--card">
              <p>Kalau unduhan tidak dimulai, cek ulang link ini.</p>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={runCheck}
                disabled={loading}
              >
                Cek ulang
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={handleClear}
                aria-label="Bersihkan input dan hasil"
              >
                Bersihkan
              </button>
            </div>
          )}
        </div>
        )}

        <HowItWorks />
        <MediaTypes />
        <PlatformGrid platforms={platforms} />
        <ScrollFadeUp />
      </main>

      <footer>
        <p>
          Gunakan hanya untuk konten milikmu atau yang kamu punya izinnya. Sebagian link
          diproses lewat layanan pihak ketiga.{" "}
          <a className="footer__link" href="/disclaimer">Disclaimer</a>
        </p>
      </footer>
    </>
  );
}
