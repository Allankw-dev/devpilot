"use client";

import { useMotionValueEvent, useReducedMotion, useSpring } from "motion/react";
import { type RefObject, useEffect } from "react";

// Settles in about half a second with one small overshoot, like --ease-spring in globals.css.
const SPRING = { stiffness: 140, damping: 16 };

/**
 * Follows a mouse over `area` with a spring and hands `apply` its place, from -1 to 1 on each axis (0, 0 at rest).
 * A finger counts only with `touch`; the area then needs `touch-action: pan-y`, so the page still scrolls. Does nothing when
 * motion is turned off.
 */
export function usePointerSpring(
  area: RefObject<HTMLElement | null>,
  apply: (x: number, y: number) => void,
  { touch = false }: { touch?: boolean } = {},
): void {
  const reduced = useReducedMotion();
  const x = useSpring(0, SPRING);
  const y = useSpring(0, SPRING);
  useMotionValueEvent(x, "change", (value) => apply(value, y.get()));
  useMotionValueEvent(y, "change", (value) => apply(x.get(), value));

  useEffect(() => {
    const element = area.current;
    if (!element || reduced) return;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" && !touch) return;
      const box = element.getBoundingClientRect();
      x.set(((event.clientX - box.left) / box.width) * 2 - 1);
      y.set(((event.clientY - box.top) / box.height) * 2 - 1);
    };
    const onLeave = () => {
      x.set(0);
      y.set(0);
    };
    element.addEventListener("pointermove", onMove);
    element.addEventListener("pointerleave", onLeave);
    return () => {
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerleave", onLeave);
    };
  }, [area, reduced, touch, x, y]);
}
