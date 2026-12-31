"use client";

import { useState } from "react";

import { describe, FILE_WIDTH, FILES, reach } from "@/components/landing/impact-graph";
import { cn } from "@/lib/utils";

const STEP_MS = 130; // so a change visibly travels from file to file

/** Press a file to see what a change to it touches. */
export function ImpactDemo() {
  const [changed, setChanged] = useState("session.ts");
  const reached = reach(changed);
  const lit = (name: string) => name === changed || reached.has(name);
  const byName = new Map(FILES.map((file) => [file.name, file]));

  return (
    <>
      <p id="impact-hint" className="text-sm text-muted-foreground">
        Press a file to change it.
      </p>
      <div role="group" aria-labelledby="impact-hint" className="relative mt-4 h-64 sm:h-72">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden className="absolute inset-0 h-full w-full overflow-visible">
          {FILES.flatMap((file) =>
            file.imports.map((name) => {
              const from = byName.get(name);
              if (!from) return null;
              const x = from.x + FILE_WIDTH;
              const bend = (file.x - x) / 2;
              const on = lit(name) && reached.has(file.name);
              return (
                <path
                  key={`${name}-${file.name}`}
                  d={`M ${x} ${from.y} C ${x + bend} ${from.y}, ${file.x - bend} ${file.y}, ${file.x} ${file.y}`}
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={on ? 2 : 1}
                  className={cn("graph-part", on ? "stroke-primary" : "stroke-border-strong")}
                  style={{ transitionDelay: `${on ? ((reached.get(file.name) ?? 1) - 1) * STEP_MS : 0}ms` }}
                />
              );
            }),
          )}
        </svg>
        {FILES.map((file) => {
          const look = cn(
            "graph-part absolute flex h-8 -translate-y-1/2 items-center justify-center rounded-md border px-1 font-mono text-[0.66rem] sm:h-9 sm:text-xs",
            file.name === changed
              ? "border-primary bg-primary font-medium text-primary-foreground"
              : reached.has(file.name)
                ? file.test
                  ? "border-success bg-success/12 text-success"
                  : "border-primary bg-primary/15 text-foreground"
                : "border-border bg-sidebar text-muted-foreground",
          );
          const place = {
            left: `${file.x}%`,
            top: `${file.y}%`,
            width: `${FILE_WIDTH}%`,
            transitionDelay: `${(reached.get(file.name) ?? 0) * STEP_MS}ms`,
          };
          return file.test ? (
            <span key={file.name} className={look} style={place}>
              {file.name}
            </span>
          ) : (
            <button
              key={file.name}
              type="button"
              aria-pressed={file.name === changed}
              onClick={() => setChanged(file.name)}
              className={cn(look, "hover:border-primary")}
              style={place}
            >
              {file.name}
            </button>
          );
        })}
      </div>
      <p aria-live="polite" className="mt-5 min-h-12 border-t border-border pt-3 text-sm">
        {describe(changed)}
      </p>
    </>
  );
}
