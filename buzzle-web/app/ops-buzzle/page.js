"use client";

import { useCallback, useEffect, useState } from "react";
import PLATFORMS from "../platforms";
import styles from "./ops.module.css";

const ERR_TEXT = {
  forbidden: "Akun Google tidak terdaftar di whitelist admin.",
  state: "Sesi login kedaluwarsa. Coba masuk lagi.",
  token: "Gagal menukar token OAuth Google. Coba lagi.",
  userinfo: "Gagal membaca profil Google. Coba lagi.",
  config: "Google OAuth belum dikonfigurasi di server.",
  oauth: "Terjadi kesalahan saat login Google.",
};

const REASON_LABEL = {
  web_probe: "Probe Web",
  honeypot_feed: "Honeypot",
  cross_site: "Cross-site",
  no_accept_lang: "Tanpa Bahasa",
  bot_ua: "Bot UA",
  bad_origin: "Origin Salah",
  bad_mode: "Mode Fetch",
  bad_turnstile: "Turnstile Gagal",
  missing_turnstile: "Tanpa Turnstile",
  replay_turnstile: "Replay Turnstile",
  turnstile_net: "Turnstile Timeout",
  bad_pow: "PoW Salah",
  missing_pow: "Tanpa PoW",
  missing_session: "Tanpa Sesi",
  bad_session_cookie: "Cookie Sesi",
  bad_session_sig: "Sesi Palsu",
  replay_session: "Replay Sesi",
  too_fast: "Terlalu Cepat",
  cooldown: "Cooldown",
  rate_limited: "Rate Limit",
};

function formatReason(code) {
  const key = String(code || "").toLowerCase();
  return REASON_LABEL[key] || key.replace(/_/g, " ");
}

function formatDiskGb(mb) {
  const n = Number(mb);
  if (!Number.isFinite(n)) return "-";
  if (n >= 1024) return `${(n / 1024).toFixed(1).replace(".", ",")} GB`;
  return `${n} MB`;
}

function formatUptime(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}h ${h}j`;
  if (h > 0) return `${h}j ${m}m`;
  return `${m}m`;
}

function statusClass(status) {
  if (status === "OK") return styles.logOk;
  if (status === "BLOCKED" || status === "BANNED" || status === "RATE_LIMITED" || status === "INTERNAL") {
    return styles.logDanger;
  }
  return styles.logWarn;
}

function isPrivateIp(ip) {
  if (!ip || ip === "-") return true;
  return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$)/.test(ip);
}

function parseMetaRest(rest) {
  const parts = String(rest || "")
    .split(" · ")
    .map((p) => p.trim())
    .filter(Boolean);
  let reason = "";
  let idx = 0;
  if (parts[0]?.startsWith("reason=")) {
    reason = parts[0].slice(7);
    idx = 1;
  }
  const ip = parts[idx] || "";
  const region = parts[idx + 1] && parts[idx + 1] !== "-" ? parts[idx + 1] : "";
  const isp = parts[idx + 2] && parts[idx + 2] !== "-" ? parts[idx + 2] : "";
  const ua = parts.slice(idx + 3).join(" · ");
  return { reason, ip, region, isp, ua };
}

function initialsOf(nameOrEmail) {
  const s = String(nameOrEmail || "A").trim();
  const words = s.split(/\s+/);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return s.slice(0, 2).toUpperCase();
}

function buildSmoothPath(pts) {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i += 1) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const cx = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

function PlatformIcon({ id, name }) {
  const entry = PLATFORMS[id];
  if (entry?.path) {
    return (
      <span className={styles.platformLogo} aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <path d={entry.path} />
        </svg>
      </span>
    );
  }
  const shortTag = id === "douyin" ? "Dy" : id === "snackvideo" ? "Sv" : name.slice(0, 2);
  return (
    <span className={styles.platformLogo} aria-hidden="true">
      <span className={styles.platformWord}>{shortTag}</span>
    </span>
  );
}

function NavIcon({ name }) {
  if (name === "overview") {
    return (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
      </svg>
    );
  }
  if (name === "logs") {
    return (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="4 17 10 11 4 5" />
        <line x1="12" y1="19" x2="20" y2="19" />
      </svg>
    );
  }
  if (name === "health") {
    return (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2" y="3" width="20" height="7" rx="1.5" />
        <rect x="2" y="14" width="20" height="7" rx="1.5" />
        <line x1="6" y1="6.5" x2="6.01" y2="6.5" />
        <line x1="6" y1="17.5" x2="6.01" y2="17.5" />
      </svg>
    );
  }
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  );
}

function TrafficAreaChart({ series, selectedIdx, onSelect }) {
  const W = 600;
  const H = 160;
  const padX = 10;
  const padTop = 14;
  const padBottom = 22;
  const plotW = W - padX * 2;
  const plotH = H - padTop - padBottom;
  const baseY = padTop + plotH;

  const n = series.length;
  const maxVal = Math.max(4, ...series.map((b) => Math.max(b.ok, b.blocked)));
  const yOf = (v) => padTop + plotH - (v / maxVal) * plotH;
  const xOf = (i) => (n > 1 ? padX + (i / (n - 1)) * plotW : padX + plotW / 2);

  const okPts = series.map((b, i) => ({ x: xOf(i), y: yOf(b.ok) }));
  const errPts = series.map((b, i) => ({ x: xOf(i), y: yOf(b.blocked) }));
  const okLine = buildSmoothPath(okPts);
  const errLine = buildSmoothPath(errPts);
  const okArea =
    okPts.length > 0
      ? `${okLine} L ${okPts[okPts.length - 1].x.toFixed(1)} ${baseY} L ${okPts[0].x.toFixed(1)} ${baseY} Z`
      : "";

  const colW = n > 0 ? plotW / n : plotW;
  const active = selectedIdx >= 0 && selectedIdx < n ? selectedIdx : -1;

  return (
    <svg
      className={styles.chartSvg}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="Grafik trafik normal dan diblokir"
    >
      <defs>
        <linearGradient id="opsAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--ops-chart)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--ops-chart)" stopOpacity="0" />
        </linearGradient>
      </defs>

      {[0, 0.5, 1].map((ratio) => {
        const y = padTop + plotH * ratio;
        return (
          <line
            key={ratio}
            x1={padX}
            y1={y}
            x2={W - padX}
            y2={y}
            stroke="var(--ops-border)"
            strokeWidth="1"
          />
        );
      })}

      {okArea ? <path d={okArea} fill="url(#opsAreaGrad)" /> : null}
      {okLine ? (
        <path d={okLine} fill="none" stroke="var(--ops-chart)" strokeWidth="2" strokeLinecap="round" />
      ) : null}
      {errLine ? (
        <path
          d={errLine}
          fill="none"
          stroke="var(--ops-err)"
          strokeWidth="1.6"
          strokeDasharray="4 3"
          strokeLinecap="round"
        />
      ) : null}

      {active >= 0 ? (
        <g>
          <line
            x1={okPts[active].x}
            y1={padTop}
            x2={okPts[active].x}
            y2={baseY}
            stroke="var(--ops-border-strong)"
            strokeWidth="1"
          />
          <circle cx={okPts[active].x} cy={okPts[active].y} r="4" fill="var(--ops-chart)" />
          <circle cx={errPts[active].x} cy={errPts[active].y} r="3.5" fill="var(--ops-err)" />
        </g>
      ) : null}

      <text x={padX} y={H - 5} fill="var(--ops-subtle)" fontSize="10" fontFamily="monospace">
        {series[0]?.short || ""}
      </text>
      <text
        x={W / 2}
        y={H - 5}
        textAnchor="middle"
        fill="var(--ops-subtle)"
        fontSize="10"
        fontFamily="monospace"
      >
        {series[Math.floor(n / 2)]?.short || ""}
      </text>
      <text
        x={W - padX}
        y={H - 5}
        textAnchor="end"
        fill="var(--ops-subtle)"
        fontSize="10"
        fontFamily="monospace"
      >
        {series[n - 1]?.short || ""}
      </text>

      {series.map((b, i) => (
        <rect
          key={b.label}
          className={styles.chartHit}
          x={padX + i * colW}
          y={0}
          width={colW}
          height={baseY}
          onClick={() => onSelect(active === i ? -1 : i)}
        >
          <title>{`${b.label} WIB · Normal ${b.ok} · Blokir ${b.blocked}`}</title>
        </rect>
      ))}
    </svg>
  );
}

export default function OpsPage() {
  const [authState, setAuthState] = useState("checking"); // checking | guest | authed
  const [user, setUser] = useState(null);
  const [avatarErr, setAvatarErr] = useState(false);
  const [authErr, setAuthErr] = useState("");
  const [lightMode, setLightMode] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const [view, setView] = useState("overview"); // overview | logs | health | security
  const [overview, setOverview] = useState(null);
  const [range, setRange] = useState("1d");
  const [selectedBucket, setSelectedBucket] = useState(-1);

  const [logs, setLogs] = useState([]);
  const [logFilter, setLogFilter] = useState("all");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [showAllUa, setShowAllUa] = useState(false);
  const [expandedRow, setExpandedRow] = useState(-1);
  const [loadingData, setLoadingData] = useState(false);
  const [notice, setNotice] = useState("");

  const [testingId, setTestingId] = useState("");
  const [editingPlatform, setEditingPlatform] = useState("");
  const [sampleDraft, setSampleDraft] = useState("");
  const [savingSample, setSavingSample] = useState(false);

  const [banIpDraft, setBanIpDraft] = useState("");
  const [banHours, setBanHours] = useState("6");
  const [banning, setBanning] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get("err");
    if (err && ERR_TEXT[err]) setAuthErr(ERR_TEXT[err]);
    try {
      if (localStorage.getItem("buzzle_ops_theme") === "light") setLightMode(true);
    } catch {
      /* abaikan */
    }
  }, []);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  function toggleTheme() {
    setLightMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("buzzle_ops_theme", next ? "light" : "dark");
      } catch {
        /* abaikan */
      }
      return next;
    });
  }

  const fetchOverview = useCallback(async (rangeVal = "1d") => {
    const res = await fetch(`/api/ops/overview?range=${encodeURIComponent(rangeVal)}`, {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (res.status === 401) {
      setAuthState("guest");
      setUser(null);
      return null;
    }
    const data = await res.json().catch(() => null);
    if (data?.ok) setOverview(data);
    return data;
  }, []);

  const fetchLogs = useCallback(async (filterVal) => {
    const params = new URLSearchParams({ limit: "200", filter: filterVal });
    const res = await fetch(`/api/ops/logs?${params.toString()}`, {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (res.status === 401) {
      setAuthState("guest");
      setUser(null);
      return;
    }
    const data = await res.json().catch(() => null);
    if (data?.ok && Array.isArray(data.items)) setLogs(data.items);
  }, []);

  const refreshAll = useCallback(async () => {
    setLoadingData(true);
    try {
      await Promise.all([fetchOverview(range), fetchLogs(logFilter)]);
    } finally {
      setLoadingData(false);
    }
  }, [fetchOverview, fetchLogs, range, logFilter]);

  useEffect(() => {
    let active = true;
    fetch("/api/ops/me", { cache: "no-store", credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active) return;
        if (data?.ok && data.user) {
          setUser(data.user);
          setAuthState("authed");
        } else {
          setAuthState("guest");
        }
      })
      .catch(() => {
        if (active) setAuthState("guest");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (authState !== "authed") return undefined;
    refreshAll();
    if (!autoRefresh) return undefined;
    const timer = setInterval(() => {
      fetchOverview(range);
      fetchLogs(logFilter);
    }, 10_000);
    return () => clearInterval(timer);
  }, [authState, autoRefresh, fetchOverview, fetchLogs, range, logFilter, refreshAll]);

  useEffect(() => {
    if (authState !== "authed" || !overview?.health?.running) return undefined;
    const timer = setInterval(() => {
      fetchOverview(range);
    }, 2500);
    return () => clearInterval(timer);
  }, [authState, overview?.health?.running, fetchOverview, range]);

  async function handleLogout() {
    setMenuOpen(false);
    await fetch("/api/ops/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
    setUser(null);
    setOverview(null);
    setLogs([]);
    setAuthState("guest");
  }

  async function handleRunHealth(platformId = "") {
    setNotice("");
    setTestingId(platformId || "__all__");
    try {
      const res = await fetch("/api/ops/health/run", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(platformId ? { platform: platformId } : {}),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok) {
        if (data.snapshot) {
          setOverview((prev) => (prev ? { ...prev, health: data.snapshot } : prev));
        }
        setNotice(
          platformId ? `Tes ${platformId} selesai.` : "Tes 12 platform berjalan di latar belakang…"
        );
        fetchOverview(range);
      } else {
        setNotice(data?.error || "Gagal menjalankan tes platform.");
      }
    } finally {
      setTestingId("");
    }
  }

  async function handleSaveSample(platformId) {
    setSavingSample(true);
    setNotice("");
    try {
      const res = await fetch("/api/ops/health/sample", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform: platformId, url: sampleDraft }),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok) {
        setOverview((prev) => (prev ? { ...prev, health: data.health } : prev));
        setEditingPlatform("");
        setSampleDraft("");
        setNotice(`URL uji ${platformId} diperbarui.`);
      } else {
        setNotice(data?.error || "Gagal menyimpan URL uji.");
      }
    } finally {
      setSavingSample(false);
    }
  }

  async function handleBanIp(targetIp, hoursVal = 6) {
    const ip = String(targetIp || "").trim();
    if (!ip) return;
    setBanning(true);
    setNotice("");
    try {
      const res = await fetch("/api/ops/ban", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ip, hours: Number(hoursVal) || 6 }),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok) {
        setBanIpDraft("");
        setNotice(`IP ${data.ip} diblokir ${data.hours} jam.`);
        fetchOverview(range);
      } else {
        setNotice(data?.error || "Gagal memblokir IP.");
      }
    } finally {
      setBanning(false);
    }
  }

  async function handleUnban(ip) {
    setNotice("");
    const res = await fetch("/api/ops/unban", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ip }),
    });
    const data = await res.json().catch(() => null);
    if (data?.ok) {
      setNotice(`IP ${ip} di-unban.`);
      fetchOverview(range);
    }
  }

  const pageCls = `${styles.page} ${lightMode ? styles.pageLight : ""}`;

  if (authState === "checking") {
    return (
      <div className={pageCls}>
        <main className={styles.loginWrap}>
          <div className={styles.loginCard}>
            <h1 className={styles.loginTitle}>Buzzle Ops</h1>
            <p className={styles.loginSub}>Memeriksa sesi admin…</p>
          </div>
        </main>
      </div>
    );
  }

  if (authState !== "authed") {
    return (
      <div className={pageCls}>
        <main className={styles.loginWrap}>
          <div className={styles.loginCard}>
            <div>
              <h1 className={styles.loginTitle}>Buzzle Ops</h1>
              <p className={styles.loginSub}>
                Pantau trafik, log request WIB, keamanan, dan status 12 platform.
              </p>
            </div>
            {authErr ? <div className={styles.alert}>{authErr}</div> : null}
            <a href="/api/ops/auth/google" className={styles.googleBtn}>
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8Z" />
                <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-3l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.2 0-5.9-2.1-6.9-5H1.1v3.1A12 12 0 0 0 12 24Z" />
                <path fill="#FBBC05" d="M5.1 14.2a7.2 7.2 0 0 1 0-4.4V6.7H1.1a12 12 0 0 0 0 10.6l4-3.1Z" />
                <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A11.9 11.9 0 0 0 12 0 12 12 0 0 0 1.1 6.7l4 3.1c1-2.9 3.7-5 6.9-5Z" />
              </svg>
              Masuk dengan Google
            </a>
            <a href="/" className={styles.backLink}>
              Kembali ke Buzzle
            </a>
          </div>
        </main>
      </div>
    );
  }

  const traffic = overview?.traffic;
  const server = overview?.server;
  const bans = overview?.bans || [];
  const health = overview?.health;
  const platforms = health?.platforms || [];
  const okPlatforms = platforms.filter((p) => p.status === "OK").length;
  const failPlatforms = platforms.filter((p) => p.status === "FAIL").length;
  const testedPlatforms = okPlatforms + failPlatforms;
  const series = traffic?.series || [];
  const topPlatforms = traffic?.topPlatforms || [];
  const topReasons = traffic?.topReasons || [];

  const navItems = [
    { id: "overview", label: "Ringkasan", count: "" },
    { id: "logs", label: "Log", count: logs.length ? String(logs.length) : "" },
    {
      id: "health",
      label: "Platform",
      count: `${okPlatforms}/${testedPlatforms || platforms.length}`,
      alert: failPlatforms > 0,
    },
    {
      id: "security",
      label: "Keamanan",
      count: bans.length ? String(bans.length) : "",
      alert: bans.length > 0,
    },
  ];

  const clockShort = overview?.nowWib ? `${overview.nowWib.slice(11, 16)} WIB` : "";

  return (
    <div className={pageCls}>
      <div className={styles.appShell}>
        {/* Desktop Sidebar */}
        <aside className={styles.sidebar} aria-label="Navigasi panel">
          <div className={styles.sideTop}>
            <div className={styles.sideBrand}>
              <span className={styles.barBrand}>Buzzle Ops</span>
              <span className={styles.barClock}>{overview?.nowWib ? `${overview.nowWib} WIB` : "…"}</span>
            </div>
            <nav className={styles.sideNav}>
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`${styles.sideItem} ${view === item.id ? styles.sideItemActive : ""}`}
                  onClick={() => setView(item.id)}
                >
                  <span className={styles.sideItemLeft}>
                    <NavIcon name={item.id} />
                    {item.label}
                  </span>
                  {item.count ? (
                    <span className={`${styles.sideCount} ${item.alert ? styles.sideCountErr : ""}`}>
                      {item.count}
                    </span>
                  ) : null}
                </button>
              ))}
            </nav>
          </div>

          <div className={styles.sideFooter}>
            <div className={styles.sideUser}>
              {user?.picture && !avatarErr ? (
                <img
                  src={user.picture}
                  alt=""
                  className={styles.avatarImg}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarErr(true)}
                />
              ) : (
                <span className={styles.avatarInit}>{initialsOf(user?.name || user?.email)}</span>
              )}
              <span className={styles.sideEmail}>{user?.email}</span>
            </div>
            <button type="button" className={styles.menuItem} onClick={refreshAll} disabled={loadingData}>
              <span>{loadingData ? "Memuat…" : "Segarkan data"}</span>
            </button>
            <button type="button" className={styles.menuItem} onClick={toggleTheme}>
              <span>Mode tampilan</span>
              <span className={styles.sideCount}>{lightMode ? "Terang" : "Gelap"}</span>
            </button>
            <a href="/" className={styles.menuItem}>
              <span>Buka Buzzle</span>
            </a>
            <button
              type="button"
              className={`${styles.menuItem} ${styles.menuDanger}`}
              onClick={handleLogout}
            >
              <span>Keluar</span>
            </button>
          </div>
        </aside>

        {/* Main Column */}
        <div className={styles.mainWrap}>
          {/* Mobile Slim Top Bar */}
          <header className={styles.mobileBar}>
            <div className={styles.barTitleGroup}>
              <span className={styles.barBrand}>Buzzle Ops</span>
              {clockShort ? <span className={styles.barClock}>{clockShort}</span> : null}
            </div>
            <div className={styles.barRight}>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={refreshAll}
                disabled={loadingData}
                aria-label="Segarkan data"
              >
                <svg
                  className={loadingData ? styles.spin : undefined}
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="23 4 23 10 17 10" />
                  <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                </svg>
              </button>
              <button
                type="button"
                className={styles.avatarBtn}
                onClick={() => setMenuOpen((v) => !v)}
                aria-expanded={menuOpen}
                aria-label="Menu akun"
              >
                {user?.picture && !avatarErr ? (
                  <img
                    src={user.picture}
                    alt=""
                    className={styles.avatarImg}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarErr(true)}
                  />
                ) : (
                  <span className={styles.avatarInit}>{initialsOf(user?.name || user?.email)}</span>
                )}
              </button>

              {menuOpen ? (
                <>
                  <div className={styles.menuBackdrop} onClick={() => setMenuOpen(false)} />
                  <div className={styles.menuDrop} role="menu">
                    <div className={styles.menuEmail}>{user?.email}</div>
                    <button
                      type="button"
                      className={styles.menuItem}
                      onClick={() => {
                        toggleTheme();
                        setMenuOpen(false);
                      }}
                    >
                      <span>Tema {lightMode ? "Gelap" : "Terang"}</span>
                    </button>
                    <a href="/" className={styles.menuItem}>
                      <span>Buka Web Buzzle</span>
                    </a>
                    <button
                      type="button"
                      className={`${styles.menuItem} ${styles.menuDanger}`}
                      onClick={handleLogout}
                    >
                      <span>Keluar</span>
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          </header>

          <main className={styles.content}>
            {notice ? <div className={styles.toast}>{notice}</div> : null}

            {/* VIEW 1: RINGKASAN (OVERVIEW) */}
            {view === "overview" ? (
              <>
                <div className={styles.secHead}>
                  <div className={styles.rangeGroup} role="group" aria-label="Rentang waktu">
                    {[
                      { id: "1d", label: "Hari Ini" },
                      { id: "7d", label: "7 Hari" },
                      { id: "30d", label: "30 Hari" },
                    ].map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        className={`${styles.rangeBtn} ${range === r.id ? styles.rangeBtnActive : ""}`}
                        onClick={() => {
                          setRange(r.id);
                          setSelectedBucket(-1);
                        }}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                  {traffic ? (
                    <span className={styles.secSub}>
                      {traffic.fromDate === traffic.toDate
                        ? `${traffic.toDate} WIB`
                        : `${traffic.fromDate} – ${traffic.toDate}`}
                    </span>
                  ) : null}
                </div>

                {/* Unified Plausible-style KPI + Smooth Area Chart */}
                <section className={styles.heroCard} aria-label="Ringkasan trafik">
                  <div className={styles.kpiGrid}>
                    <div className={styles.kpiCell}>
                      <span className={styles.kpiLabel}>Total Trafik</span>
                      <span className={styles.kpiVal}>{traffic?.totalRequests ?? "-"}</span>
                      <span className={styles.kpiFoot}>{traffic?.uniqueVisitors ?? 0} IP unik</span>
                    </div>
                    <div className={styles.kpiCell}>
                      <span className={styles.kpiLabel}>Resolve OK</span>
                      <span className={`${styles.kpiVal} ${styles.kpiOk}`}>
                        {traffic?.resolveOk ?? "-"}
                      </span>
                      <span className={styles.kpiFoot}>Gagal {traffic?.resolveFail ?? 0}</span>
                    </div>
                    <div className={styles.kpiCell}>
                      <span className={styles.kpiLabel}>Unduh OK</span>
                      <span className={`${styles.kpiVal} ${styles.kpiChart}`}>
                        {traffic?.downloadOk ?? "-"}
                      </span>
                      <span className={styles.kpiFoot}>Web {traffic?.web ?? 0} hit</span>
                    </div>
                    <div className={styles.kpiCell}>
                      <span className={styles.kpiLabel}>Diblokir / Probe</span>
                      <span className={`${styles.kpiVal} ${styles.kpiErr}`}>
                        {traffic?.blocked ?? "-"}
                      </span>
                      <span className={styles.kpiFoot}>Ban aktif {bans.length}</span>
                    </div>
                  </div>

                  {series.length > 0 ? (
                    <div className={styles.chartBox}>
                      <div className={styles.chartMeta}>
                        <span className={styles.chartReadout}>
                          {selectedBucket >= 0 && series[selectedBucket] ? (
                            <>
                              <b>{series[selectedBucket].label} WIB</b> · Normal{" "}
                              <b>{series[selectedBucket].ok}</b> · Blokir{" "}
                              <b>{series[selectedBucket].blocked}</b>
                            </>
                          ) : (
                            "Ketuk grafik untuk detail"
                          )}
                        </span>
                        <div className={styles.chartLegend}>
                          <span className={styles.legendDot}>
                            <span className={styles.dotOk} /> Normal
                          </span>
                          <span className={styles.legendDot}>
                            <span className={styles.dotErr} /> Blokir
                          </span>
                        </div>
                      </div>
                      <TrafficAreaChart
                        series={series}
                        selectedIdx={selectedBucket}
                        onSelect={setSelectedBucket}
                      />
                    </div>
                  ) : null}
                </section>

                <div className={styles.twoCol}>
                  {/* Platform Terpopuler */}
                  <section className={styles.card} aria-label="Platform terpopuler">
                    <div className={styles.cardHead}>
                      <h2 className={styles.cardTitle}>Platform Terpopuler</h2>
                      <span className={styles.cardMeta}>{traffic?.resolveOk ?? 0} resolve</span>
                    </div>
                    {topPlatforms.length === 0 ? (
                      <span className={styles.secSub}>Belum ada resolve di periode ini.</span>
                    ) : (
                      <div className={styles.rankList}>
                        {topPlatforms.slice(0, 6).map((p) => (
                          <div key={p.id} className={styles.rankItem}>
                            <div className={styles.rankTop}>
                              <span className={styles.rankBrand}>
                                <PlatformIcon id={p.id} name={PLATFORMS[p.id]?.name || p.id} />
                                {PLATFORMS[p.id]?.name || p.id}
                              </span>
                              <span className={styles.rankNum}>
                                {p.count} ({p.pct}%)
                              </span>
                            </div>
                            <div className={styles.meterTrack}>
                              <div
                                className={styles.meterFill}
                                style={{ width: `${Math.max(4, p.pct)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Kesehatan Server */}
                  <section className={styles.card} aria-label="Kesehatan server">
                    <div className={styles.cardHead}>
                      <h2 className={styles.cardTitle}>Kesehatan Server</h2>
                      <span className={failPlatforms > 0 ? styles.stateErr : styles.stateOk}>
                        {okPlatforms}/{testedPlatforms || platforms.length} OK
                      </span>
                    </div>
                    {server ? (
                      <div className={styles.sysRows}>
                        <div className={styles.sysMetricRow}>
                          <div className={styles.sysMetricTop}>
                            <span className={styles.sysMetricLabel}>RAM VPS</span>
                            <span className={styles.sysMetricVal}>{server.usedRamPct ?? "-"}%</span>
                          </div>
                          <div className={styles.meterTrack}>
                            <div
                              className={`${styles.meterFill} ${(server.usedRamPct ?? 0) >= 90 ? styles.meterWarn : ""}`}
                              style={{ width: `${Math.min(100, Math.max(2, server.usedRamPct || 0))}%` }}
                            />
                          </div>
                        </div>

                        <div className={styles.sysMetricRow}>
                          <div className={styles.sysMetricTop}>
                            <span className={styles.sysMetricLabel}>Disk Sisa</span>
                            <span className={styles.sysMetricVal}>
                              {formatDiskGb(server.diskFreeMb)} ({server.diskUsedPct ?? "-"}% terpakai)
                            </span>
                          </div>
                          <div className={styles.meterTrack}>
                            <div
                              className={`${styles.meterFill} ${
                                server.diskFreeMb !== null &&
                                (server.diskFreeMb < 500 || (server.diskUsedPct ?? 0) >= 90)
                                  ? styles.meterWarn
                                  : ""
                              }`}
                              style={{ width: `${Math.min(100, Math.max(2, server.diskUsedPct || 0))}%` }}
                            />
                          </div>
                        </div>

                        <div className={styles.sysMetricTop}>
                          <span className={styles.sysMetricLabel}>Memori API / Uptime</span>
                          <span className={styles.sysMetricVal}>
                            {server.rssMb} MB · {formatUptime(server.uptimeSec)}
                          </span>
                        </div>
                      </div>
                    ) : null}
                  </section>
                </div>
              </>
            ) : null}

            {/* VIEW 2: LOG REQUEST (BETTER STACK STYLE) */}
            {view === "logs" ? (
              <>
                <div className={styles.secHead}>
                  <h2 className={styles.secTitle}>Log Request</h2>
                  <span className={styles.secSub}>Terbaru di atas · {logs.length} baris</span>
                </div>

                <div className={styles.logControls}>
                  <div className={styles.filterGroup}>
                    {[
                      { id: "all", label: "Semua" },
                      { id: "api", label: "API" },
                      { id: "web", label: "WEB" },
                      { id: "blocked", label: "Diblokir" },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className={`${styles.filterTab} ${logFilter === f.id ? styles.filterTabActive : ""}`}
                        onClick={() => {
                          setLogFilter(f.id);
                          setExpandedRow(-1);
                        }}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <div className={styles.logRight}>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showAllUa}
                      className={`${styles.switchBtn} ${showAllUa ? styles.switchOn : ""}`}
                      onClick={() => setShowAllUa((v) => !v)}
                    >
                      <span>UA</span>
                      <span className={styles.switchTrack} aria-hidden="true">
                        <span className={styles.switchThumb} />
                      </span>
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoRefresh}
                      className={`${styles.switchBtn} ${autoRefresh ? styles.switchOn : ""}`}
                      onClick={() => setAutoRefresh((v) => !v)}
                    >
                      <span>Auto</span>
                      <span className={styles.switchTrack} aria-hidden="true">
                        <span className={styles.switchThumb} />
                      </span>
                    </button>
                  </div>
                </div>

                {logs.length === 0 ? (
                  <div className={styles.empty}>Belum ada baris log.</div>
                ) : (
                  <div className={styles.logFrame}>
                    {logs.map((row, idx) => {
                      const meta = row.rest ? parseMetaRest(row.rest) : null;
                      const isAlert =
                        (row.kind === "API" &&
                          (row.status === "BLOCKED" ||
                            row.status === "BANNED" ||
                            row.status === "RATE_LIMITED")) ||
                        (row.kind === "WEB" && row.suspicious);
                      const open = showAllUa || expandedRow === idx;

                      return (
                        <div key={`${row.date}-${row.time}-${idx}`} className={styles.logRowBtn}>
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => setExpandedRow((cur) => (cur === idx ? -1 : idx))}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setExpandedRow((cur) => (cur === idx ? -1 : idx));
                              }
                            }}
                          >
                            {row.kind === "API" ? (
                              <div className={styles.logHead}>
                                <span className={styles.logTime}>{row.time}</span>
                                <span className={styles.badgeApi}>API</span>
                                <span className={styles.logMain}>{row.event}</span>
                                <span className={styles.logMain}>{row.platform}</span>
                                <span className={statusClass(row.status)}>{row.status}</span>
                                <span className={row.ms >= 1000 ? styles.logWarn : styles.logMs}>
                                  {row.ms}ms
                                </span>
                                {meta?.reason ? (
                                  <span className={styles.logDanger}>
                                    {formatReason(meta.reason)}
                                  </span>
                                ) : null}
                              </div>
                            ) : row.kind === "WEB" ? (
                              <div className={styles.logHead}>
                                <span className={styles.logTime}>{row.time}</span>
                                <span className={styles.badgeWeb}>WEB</span>
                                <span className={styles.logMain}>{row.method}</span>
                                <span className={row.suspicious ? styles.logDanger : styles.logMain}>
                                  {row.path}
                                </span>
                              </div>
                            ) : (
                              <div className={styles.logSub}>{row.raw}</div>
                            )}

                            {meta ? (
                              <div className={styles.logSub}>
                                {meta.ip ? <span className={styles.logIp}>{meta.ip}</span> : null}
                                {meta.region ? <span>· {meta.region}</span> : null}
                              </div>
                            ) : null}
                          </div>

                          {open && meta ? (
                            <div className={styles.logExpanded}>
                              {meta.isp ? <div>ISP: {meta.isp}</div> : null}
                              {meta.ua ? <div>{meta.ua}</div> : null}
                              {isAlert && meta.ip && !isPrivateIp(meta.ip) ? (
                                <div className={styles.logExpandFooter}>
                                  <span>{row.date} {row.time} WIB</span>
                                  <button
                                    type="button"
                                    className={styles.banMini}
                                    disabled={banning}
                                    onClick={() => handleBanIp(meta.ip, 6)}
                                  >
                                    Ban 6 jam
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : null}

            {/* VIEW 3: STATUS 12 PLATFORM (UPTIME KUMA STYLE) */}
            {view === "health" ? (
              <>
                <div className={styles.statusHeaderCard}>
                  <div className={styles.statusMeta}>
                    <span className={failPlatforms > 0 ? styles.stateErr : styles.stateOk}>
                      {failPlatforms > 0
                        ? `${failPlatforms} platform perlu dicek`
                        : `${okPlatforms}/${testedPlatforms || platforms.length} platform berjalan normal`}
                    </span>
                    <span>
                      Cron tiap {health?.intervalHours ?? 6} jam · Terakhir:{" "}
                      {health?.lastRunWib ? `${health.lastRunWib.slice(11, 16)} WIB` : "-"} ·
                      Berikutnya: {health?.nextRunWib ? `${health.nextRunWib.slice(11, 16)} WIB` : "-"}
                    </span>
                    {health?.running ? (
                      <div className={styles.progressTrack} aria-label="Menguji platform">
                        <div className={styles.progressIndet} />
                      </div>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    onClick={() => handleRunHealth("")}
                    disabled={Boolean(health?.running || testingId)}
                  >
                    {health?.running || testingId === "__all__" ? "Menguji…" : "Tes Semua"}
                  </button>
                </div>

                <div className={styles.statusList}>
                  {platforms.map((p) => {
                    const isEditing = editingPlatform === p.id;
                    const dotCls =
                      p.status === "OK"
                        ? styles.dotStatusOk
                        : p.status === "FAIL"
                          ? styles.dotStatusFail
                          : styles.dotStatusIdle;
                    const msCls =
                      p.ms !== null && p.ms >= 1800
                        ? styles.logDanger
                        : p.ms !== null && p.ms >= 800
                          ? styles.logWarn
                          : styles.logOk;

                    return (
                      <div key={p.id} className={styles.statusRow}>
                        <div className={styles.statusRowTop}>
                          <div className={styles.statusLeft}>
                            <PlatformIcon id={p.id} name={p.name} />
                            <div className={styles.statusNameWrap}>
                              <span className={styles.statusName}>{p.name}</span>
                              <span className={styles.statusInfo}>
                                {p.ms !== null ? <span className={msCls}>{p.ms}ms</span> : null}
                                {p.status === "OK" ? <span>· {p.itemsCount} item</span> : null}
                                {p.error ? <span className={styles.logDanger}>· {p.error}</span> : null}
                                {p.checkedAtWib ? <span>· {p.checkedAtWib.slice(11, 16)} WIB</span> : null}
                              </span>
                            </div>
                          </div>
                          <div className={styles.statusRight}>
                            <span className={`${styles.statusDot} ${dotCls}`} title={p.status} />
                            <button
                              type="button"
                              className={`${styles.rowAct} ${styles.rowActPrimary}`}
                              disabled={!p.sampleUrl || Boolean(health?.running || testingId)}
                              onClick={() => handleRunHealth(p.id)}
                            >
                              {testingId === p.id ? "…" : "Tes"}
                            </button>
                            <button
                              type="button"
                              className={styles.rowAct}
                              onClick={() => {
                                if (isEditing) {
                                  setEditingPlatform("");
                                } else {
                                  setEditingPlatform(p.id);
                                  setSampleDraft(p.sampleUrl || "");
                                }
                              }}
                            >
                              {isEditing ? "Tutup" : "URL"}
                            </button>
                          </div>
                        </div>

                        {isEditing ? (
                          <div className={styles.sampleEditor}>
                            <input
                              type="url"
                              className={styles.input}
                              placeholder={`https://… link publik ${p.name}`}
                              value={sampleDraft}
                              onChange={(e) => setSampleDraft(e.target.value)}
                            />
                            <button
                              type="button"
                              className={styles.btnPrimary}
                              disabled={savingSample}
                              onClick={() => handleSaveSample(p.id)}
                            >
                              {savingSample ? "Menyimpan…" : "Simpan"}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : null}

            {/* VIEW 4: KEAMANAN & BLOKIR IP */}
            {view === "security" ? (
              <>
                <div className={styles.secHead}>
                  <h2 className={styles.secTitle}>Keamanan & Blokir</h2>
                  <span className={styles.secSub}>
                    {traffic?.blocked ?? 0} diblokir ({range === "30d" ? "30h" : range === "7d" ? "7h" : "hari ini"})
                  </span>
                </div>

                <section className={styles.card} aria-label="Rincian alasan blokir">
                  <div className={styles.cardHead}>
                    <h3 className={styles.cardTitle}>Rincian Blokir</h3>
                    <span className={styles.cardMeta}>{topReasons.length} jenis</span>
                  </div>
                  {topReasons.length === 0 ? (
                    <span className={styles.secSub}>Belum ada aktivitas diblokir pada periode ini.</span>
                  ) : (
                    <div className={styles.reasonGrid}>
                      {topReasons.map((r) => (
                        <div key={r.reason} className={styles.reasonRow}>
                          <span className={styles.reasonName}>{formatReason(r.reason)}</span>
                          <span className={styles.reasonCount}>{r.count}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className={styles.card} aria-label="Blokir IP manual">
                  <h3 className={styles.cardTitle}>Blokir IP Manual</h3>
                  <div className={styles.banFormRow}>
                    <input
                      type="text"
                      className={styles.input}
                      placeholder="Contoh: 20.51.151.233"
                      value={banIpDraft}
                      onChange={(e) => setBanIpDraft(e.target.value)}
                    />
                    <select
                      className={styles.select}
                      value={banHours}
                      onChange={(e) => setBanHours(e.target.value)}
                      aria-label="Durasi ban"
                    >
                      <option value="1">1 jam</option>
                      <option value="6">6 jam</option>
                      <option value="24">24 jam</option>
                      <option value="72">72 jam</option>
                    </select>
                    <button
                      type="button"
                      className={styles.btnDanger}
                      disabled={!banIpDraft.trim() || banning}
                      onClick={() => handleBanIp(banIpDraft, banHours)}
                    >
                      {banning ? "Memblokir…" : "Blokir IP"}
                    </button>
                  </div>
                </section>

                {bans.length === 0 ? (
                  <div className={styles.empty}>Tidak ada IP yang sedang di-ban saat ini.</div>
                ) : (
                  <div className={styles.banList}>
                    {bans.map((b) => (
                      <div key={b.ip} className={styles.banRow}>
                        <div>
                          <div className={styles.banIp}>{b.ip}</div>
                          <div className={styles.banMeta}>
                            {formatReason(b.reason)} · Sisa ~{b.remainingMin}m (sampai {b.untilWib.slice(11, 16)} WIB)
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`${styles.rowAct} ${styles.rowActPrimary}`}
                          onClick={() => handleUnban(b.ip)}
                        >
                          Unban
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : null}
          </main>
        </div>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav className={styles.bottomNav} aria-label="Navigasi bawah">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`${styles.bottomBtn} ${view === item.id ? styles.bottomBtnActive : ""}`}
            onClick={() => setView(item.id)}
          >
            <NavIcon name={item.id} />
            <span>{item.label}</span>
            {item.alert ? <span className={styles.navBadgeDot} aria-hidden="true" /> : null}
          </button>
        ))}
      </nav>
    </div>
  );
}
