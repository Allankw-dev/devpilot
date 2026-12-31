"use client";

import { useMotionValueEvent, useReducedMotion, useScroll } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { ArtChange, ArtDependents, ArtFinding, ArtLayer } from "@/components/hero-art";
import type { Hero3d, HeroPose } from "@/components/landing/hero-3d";
import { ART_LABEL } from "@/components/landing/hero-story";
import { usePointerSpring } from "@/components/landing/use-pointer-spring";
import { cn } from "@/lib/utils";

const TILT_DEG = 7;

/** Whether to download the 3D engine at all: not to save data, and not on a device that would struggle with it. */
export function worthLoading3d(): boolean {
  const { connection, deviceMemory } = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
    deviceMemory?: number;
  };
  // "3g" is allowed: browsers judge mostly by response time, so a fast line far from the server is called that too.
  if (connection?.saveData || connection?.effectiveType?.endsWith("2g")) return false;
  return (deviceMemory ?? 8) >= 4 && (navigator.hardwareConcurrency ?? 4) >= 4;
}

/** Runs `task` once the page has loaded and has nothing better to do. Returns a function that calls it off. */
function whenQuiet(task: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let idle: number | undefined;
  const wait = () => {
    if ("requestIdleCallback" in window) idle = window.requestIdleCallback(task, { timeout: 3_000 });
    else timer = setTimeout(task, 300);
  };
  if (document.readyState === "complete") wait();
  else window.addEventListener("load", wait, { once: true });
  return () => {
    window.removeEventListener("load", wait);
    clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback(idle);
  };
}

/**
 * The hero illustration. It starts as a flat picture in three layers, and becomes a solid 3D scene that plays its story once the page is
 * quiet and the picture is in view, on devices that can draw one. Both turn with the mouse and come apart on scroll; the 3D one also
 * turns with a finger, and sends its pulses again when someone comes to it. The canvas fills the nearest positioned ancestor.
 */
export function HeroScene({ className }: { className?: string }) {
  const area = useRef<HTMLDivElement>(null);
  const layers = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const solid = useRef<Hero3d | null>(null);
  const held = useRef<HeroPose>({ x: 0, y: 0, open: 0 });
  const [isSolid, setIsSolid] = useState(false);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: area, offset: ["start start", "end start"] });

  const hold = useCallback((change: Partial<HeroPose>) => {
    held.current = { ...held.current, ...change };
    const { x, y, open } = held.current;
    solid.current?.hold(held.current);
    layers.current?.style.setProperty("--tilt-x", `${-y * TILT_DEG}deg`);
    layers.current?.style.setProperty("--tilt-y", `${x * TILT_DEG}deg`);
    layers.current?.style.setProperty("--drift", String(open));
  }, []);
  usePointerSpring(area, (x, y) => hold({ x, y }), { touch: isSolid });
  useMotionValueEvent(scrollYProgress, "change", (open) => {
    if (!reduced) hold({ open });
  });

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !worthLoading3d()) return;
    let left = false;
    let inView: IntersectionObserver | undefined;
    const stop = () => {
      left = true;
      inView?.disconnect();
      solid.current?.dispose();
      solid.current = null;
      setIsSolid(false);
    };
    const start = async () => {
      if (!canvas.current || !area.current) return;
      const { startHero3d } = await import("@/components/landing/hero-3d");
      if (left) return;
      const scene = await startHero3d(canvas.current, area.current, stop);
      if (left) return scene.dispose();
      solid.current = scene;
      scene.hold(held.current);
      inView = new IntersectionObserver(
        ([entry]) => {
          if (!entry.isIntersecting) return;
          inView?.disconnect();
          setIsSolid(true);
          scene.play();
        },
        { threshold: 0.4 },
      );
      inView.observe(area.current);
    };
    const callOff = whenQuiet(() => {
      start().catch(() => {
        // Not downloaded, or this device can't draw it: the flat picture stays.
      });
    });
    return () => {
      callOff();
      stop();
    };
  }, [hold]);

  return (
    <div
      ref={area}
      role="img"
      aria-label={ART_LABEL}
      data-solid={isSolid || undefined}
      onPointerEnter={() => solid.current?.replay()}
      className={cn("hero-area", className)}
    >
      <div className="hero-scene">
        <div ref={layers} className="hero-scene-layers">
          <ArtLayer>
            <ArtDependents />
          </ArtLayer>
          <ArtLayer>
            <ArtChange />
          </ArtLayer>
          <ArtLayer>
            <ArtFinding />
          </ArtLayer>
        </div>
      </div>
      <canvas ref={canvas} className="hero-canvas" aria-hidden />
    </div>
  );
}
