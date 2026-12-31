"use client";

import { useEffect, useRef, useState } from "react";

import { usePointerSpring } from "@/components/landing/use-pointer-spring";
import { cn } from "@/lib/utils";

const TILT_DEG = 2.5;

/**
 * True while an element is still below the screen and may move: its parts then stand at their beginning (.play in globals.css), and play
 * when enough of it is seen. The server sends everything finished, so nothing is missing without scripts or motion.
 */
export function useWaiting(ref: React.RefObject<HTMLElement | null>): boolean {
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || !window.matchMedia("(prefers-reduced-motion: no-preference)").matches) return;
    const watcher = new IntersectionObserver(
      ([entry]) => {
        setWaiting(!entry.isIntersecting);
        if (entry.isIntersecting) watcher.disconnect();
      },
      { threshold: 0.3 },
    );
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [ref]);
  return waiting;
}

/** An ink slab with one worked example on it. It plays once when seen, and leans a little towards the mouse. */
export function Demo({ children, className }: { children: React.ReactNode; className?: string }) {
  const area = useRef<HTMLDivElement>(null);
  const slab = useRef<HTMLDivElement>(null);
  const waiting = useWaiting(area);
  usePointerSpring(area, (x, y) => {
    if (slab.current) slab.current.style.transform = `rotateX(${-y * TILT_DEG}deg) rotateY(${x * TILT_DEG}deg)`;
  });
  return (
    <div ref={area} data-waiting={waiting || undefined} className="demo">
      <div ref={slab} className={cn("sidebar-ink slab rounded-lg border border-border bg-card p-4 sm:p-6", className)}>
        {children}
      </div>
    </div>
  );
}
