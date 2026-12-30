"use client";

import { useRef } from "react";

import { usePointerSpring } from "@/components/landing/use-pointer-spring";

const PULL_PX = 5;

/** Its child leans a few pixels towards the mouse. For the home page's main actions only. */
export function Magnetic({ children }: { children: React.ReactNode }) {
  const area = useRef<HTMLSpanElement>(null);
  const child = useRef<HTMLSpanElement>(null);
  usePointerSpring(area, (x, y) => {
    if (child.current) child.current.style.translate = `${x * PULL_PX}px ${y * PULL_PX}px`;
  });
  // The outer element stays put, so the child can't slip away from the mouse that moves it.
  return (
    <span ref={area} className="inline-block">
      <span ref={child} className="inline-block">
        {children}
      </span>
    </span>
  );
}
