"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";

const CLOSE_MS = 450;
const OPEN_MS = 550;
const REDUCED_MS = 150;
const EASING = "cubic-bezier(0.76, 0, 0.24, 1)";
const FALLBACK_OPEN_MS = 1500;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export default function RouteCurtain() {
  const router = useRouter();
  const pathname = usePathname();
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const animRef = useRef<Animation | null>(null);
  const phaseRef = useRef<"idle" | "closing" | "covering" | "opening">("idle");
  const fallbackTimerRef = useRef<number | null>(null);

  const clearFallback = useCallback(() => {
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  const resetSheet = useCallback(() => {
    clearFallback();
    animRef.current?.cancel();
    animRef.current = null;
    phaseRef.current = "idle";
    const sheet = sheetRef.current;
    if (!sheet) return;
    sheet.dataset.state = "idle";
    sheet.style.transform = "translateY(-100%)";
    sheet.style.opacity = "";
  }, [clearFallback]);

  const openCurtain = useCallback(() => {
    clearFallback();
    const sheet = sheetRef.current;
    if (!sheet || phaseRef.current === "idle" || phaseRef.current === "opening") {
      return;
    }
    phaseRef.current = "opening";
    sheet.dataset.state = "opening";

    window.requestAnimationFrame(() => {
      if (phaseRef.current !== "opening") return;
      const el = sheetRef.current;
      if (!el || typeof el.animate !== "function") {
        resetSheet();
        return;
      }

      animRef.current?.cancel();
      const reduced = prefersReducedMotion();
      const frames: Keyframe[] = reduced
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [{ transform: "translateY(0)" }, { transform: "translateY(100%)" }];

      const anim = el.animate(frames, {
        duration: reduced ? REDUCED_MS : OPEN_MS,
        easing: EASING,
        fill: "forwards",
      });
      animRef.current = anim;
      anim.finished.then(resetSheet, resetSheet);
    });
  }, [clearFallback, resetSheet]);

  useEffect(() => {
    if (phaseRef.current === "covering") {
      openCurtain();
    }
  }, [pathname, openCurtain]);

  useEffect(() => {
    function handleClick(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;

      const rawHref = anchor.getAttribute("href") || "";
      if (
        !rawHref ||
        rawHref.startsWith("#") ||
        rawHref.startsWith("mailto:") ||
        rawHref.startsWith("tel:")
      ) {
        return;
      }

      let dest: URL;
      try {
        dest = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }

      if (dest.origin !== window.location.origin) return;
      if (dest.pathname.startsWith("/api/")) return;
      if (
        dest.pathname === window.location.pathname &&
        dest.search === window.location.search
      ) {
        return;
      }

      const sheet = sheetRef.current;
      if (!sheet || typeof sheet.animate !== "function") return;
      if (phaseRef.current !== "idle") {
        event.preventDefault();
        return;
      }

      event.preventDefault();
      phaseRef.current = "closing";
      sheet.dataset.state = "closing";

      const nextUrl = `${dest.pathname}${dest.search}${dest.hash}`;
      const reduced = prefersReducedMotion();
      animRef.current?.cancel();

      if (reduced) {
        sheet.style.transform = "translateY(0)";
        sheet.style.opacity = "0";
      } else {
        sheet.style.transform = "translateY(-100%)";
        sheet.style.opacity = "1";
      }

      const frames: Keyframe[] = reduced
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [{ transform: "translateY(-100%)" }, { transform: "translateY(0)" }];

      const anim = sheet.animate(frames, {
        duration: reduced ? REDUCED_MS : CLOSE_MS,
        easing: EASING,
        fill: "forwards",
      });
      animRef.current = anim;

      anim.finished.then(
        () => {
          if (phaseRef.current !== "closing") return;
          sheet.style.transform = "translateY(0)";
          sheet.style.opacity = "1";
          anim.cancel();
          animRef.current = null;
          phaseRef.current = "covering";
          sheet.dataset.state = "covering";
          window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
          router.push(nextUrl);

          clearFallback();
          fallbackTimerRef.current = window.setTimeout(openCurtain, FALLBACK_OPEN_MS);
        },
        () => {
          resetSheet();
        }
      );
    }

    document.addEventListener("click", handleClick);
    return () => {
      document.removeEventListener("click", handleClick);
      resetSheet();
    };
  }, [router, clearFallback, openCurtain, resetSheet]);

  return (
    <div
      ref={sheetRef}
      className="route-curtain"
      data-route-curtain=""
      data-state="idle"
      aria-hidden="true"
    />
  );
}
