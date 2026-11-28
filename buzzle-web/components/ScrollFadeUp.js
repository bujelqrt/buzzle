"use client";

import { useEffect } from "react";

function prefersReducedMotion() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export default function ScrollFadeUp({ rootSelector = ".wrap", itemSelector = "[data-fade]" }) {
  useEffect(() => {
    if (prefersReducedMotion() || typeof IntersectionObserver === "undefined") return undefined;

    const root = document.querySelector(rootSelector);
    if (!root) return undefined;

    const elements = Array.from(root.querySelectorAll(itemSelector));
    if (elements.length === 0) return undefined;

    const revealed = new WeakSet();
    const timers = [];
    const animations = [];
    let queue = [];
    let draining = false;

    function revealNode(el) {
      if (revealed.has(el)) return;
      revealed.add(el);

      if (typeof el.animate !== "function") {
        el.style.opacity = "1";
        el.style.transform = "";
        return;
      }

      const anim = el.animate(
        [
          { opacity: 0.001, transform: "translateY(22px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 520, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" }
      );
      animations.push(anim);
      anim.onfinish = () => {
        el.style.opacity = "1";
        el.style.transform = "";
        anim.cancel();
      };
    }

    function drain() {
      if (queue.length === 0) {
        draining = false;
        return;
      }
      draining = true;
      const next = queue.shift();
      revealNode(next);
      const id = window.setTimeout(drain, 75);
      timers.push(id);
    }

    const pendingNodes = [];
    const vh = window.innerHeight || 800;

    for (const el of elements) {
      const rect = el.getBoundingClientRect();
      // Elemen yang berada di luar viewport bawah disiapkan untuk di-fade-up saat di-scroll
      if (rect.top >= vh * 0.92) {
        el.style.opacity = "0.001";
        el.style.transform = "translateY(22px)";
        pendingNodes.push(el);
      } else {
        revealed.add(el);
      }
    }

    if (pendingNodes.length === 0) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting && !revealed.has(entry.target))
          .map((entry) => entry.target);

        if (visible.length === 0) return;

        for (const el of visible) {
          observer.unobserve(el);
          if (!queue.includes(el)) queue.push(el);
        }
        if (!draining) drain();
      },
      { threshold: 0.08, rootMargin: "0px 0px -40px 0px" }
    );

    for (const el of pendingNodes) observer.observe(el);

    return () => {
      observer.disconnect();
      for (const id of timers) window.clearTimeout(id);
      for (const anim of animations) anim.cancel();
      for (const el of elements) {
        el.style.opacity = "";
        el.style.transform = "";
      }
    };
  }, [rootSelector, itemSelector]);

  return null;
}
