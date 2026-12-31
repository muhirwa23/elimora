"use client";
import { useSyncExternalStore } from "react";

/**
 * Labs open on a laptop, desktop or tablet, never on a phone (Muhirwa, Dec 31). A phone is a touch screen whose
 * shorter side is under 600 CSS pixels: the screen itself, not the window, so a phone stays a phone when it turns
 * sideways or the keyboard opens, a tablet (600 px or more on its short side, in either direction) gets labs, and a
 * narrow window on a computer (mouse or trackpad) still gets them. The browser's name plays no part.
 */
export const PHONE_SHORT_SIDE = 600;

export function isPhone(env: { coarsePointer: boolean; screenWidth: number; screenHeight: number }): boolean {
  const short = Math.min(env.screenWidth, env.screenHeight);
  if (!(short > 0)) return false;
  return env.coarsePointer && short < PHONE_SHORT_SIDE;
}

const COARSE = "(pointer: coarse)";

function labsHereNow(): boolean {
  if (typeof window === "undefined") return true;
  const coarsePointer = window.matchMedia?.(COARSE).matches ?? false;
  return !isPhone({ coarsePointer, screenWidth: window.screen?.width ?? 0, screenHeight: window.screen?.height ?? 0 });
}

function subscribe(onChange: () => void): () => void {
  const mq = window.matchMedia?.(COARSE);
  mq?.addEventListener?.("change", onChange);
  window.addEventListener("orientationchange", onChange);
  window.addEventListener("resize", onChange);
  return () => {
    mq?.removeEventListener?.("change", onChange);
    window.removeEventListener("orientationchange", onChange);
    window.removeEventListener("resize", onChange);
  };
}

/** True where labs open (laptop, desktop, tablet); null while the page is still being drawn on the server. */
export function useLabsHere(): boolean | null {
  return useSyncExternalStore<boolean | null>(subscribe, labsHereNow, () => null);
}
