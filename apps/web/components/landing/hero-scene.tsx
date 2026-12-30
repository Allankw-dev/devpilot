"use client";

import { useMotionValueEvent, useReducedMotion, useScroll } from "motion/react";
import { useRef } from "react";

import { ArtCode, ArtLayer, ArtPanel, ArtQuestion, HERO_ART_LABEL } from "@/components/hero-art";
import { usePointerSpring } from "@/components/landing/use-pointer-spring";

const TILT_DEG = 7;

/** The hero illustration in three layers with real depth: they lean towards the mouse and drift apart on scroll. */
export function HeroScene({ className }: { className?: string }) {
  const area = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: area, offset: ["start start", "end start"] });

  usePointerSpring(area, (x, y) => {
    scene.current?.style.setProperty("--tilt-x", `${-y * TILT_DEG}deg`);
    scene.current?.style.setProperty("--tilt-y", `${x * TILT_DEG}deg`);
  });
  useMotionValueEvent(scrollYProgress, "change", (progress) => {
    if (!reduced) scene.current?.style.setProperty("--drift", String(progress));
  });

  return (
    <div ref={area} role="img" aria-label={HERO_ART_LABEL} className={className}>
      <div className="hero-scene">
        <div ref={scene} className="hero-scene-layers">
          <ArtLayer>
            <ArtPanel />
          </ArtLayer>
          <ArtLayer>
            <ArtCode />
          </ArtLayer>
          <ArtLayer>
            <ArtQuestion />
          </ArtLayer>
        </div>
      </div>
    </div>
  );
}
