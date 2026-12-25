"use client";

import { useEffect } from "react";

/** Reveals landing-page sections as they scroll into view. Does nothing when the device asks for reduced motion. */
export function ScrollReveal() {
  useEffect(() => {
    const root = document.querySelector(".lp");
    if (!root || matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const items = Array.from(root.querySelectorAll<HTMLElement>("[data-reveal]"));
    const viewport = window.innerHeight;
    // Anything already on screen is shown at once, so nothing visible flickers.
    for (const el of items) if (el.getBoundingClientRect().top < viewport * 0.92) el.classList.add("is-in");
    root.classList.add("lp-js");
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.add("is-in");
          io.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );
    for (const el of items) if (!el.classList.contains("is-in")) io.observe(el);
    return () => io.disconnect();
  }, []);
  return null;
}
