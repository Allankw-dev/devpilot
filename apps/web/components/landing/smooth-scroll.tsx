"use client";

import "lenis/dist/lenis.css";

import { useEffect } from "react";

/** Smooths wheel scrolling on the home page. Touch screens keep their own, and nothing loads when motion is turned off. */
export function SmoothScroll() {
  useEffect(() => {
    if (!window.matchMedia("(prefers-reduced-motion: no-preference) and (pointer: fine)").matches) return;
    let stop: (() => void) | undefined;
    let left = false;
    import("lenis")
      .then(({ default: Lenis }) => {
        if (left) return;
        const lenis = new Lenis({ autoRaf: true, anchors: true, stopInertiaOnNavigate: true });
        stop = () => lenis.destroy();
      })
      .catch(() => {
        // Without it the page scrolls the ordinary way.
      });
    return () => {
      left = true;
      stop?.();
    };
  }, []);
  return null;
}
