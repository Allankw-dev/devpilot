"use client";

import { useMotionValueEvent, useScroll } from "motion/react";
import { useEffect, useRef } from "react";

// The same condition as .story in globals.css: only then is the section pinned and played by scrolling.
const PLAYS = "(prefers-reduced-motion: no-preference) and (min-height: 640px)";

const STEPS = [
  ["A pull request changes a few files", "The diff shows what changed. It doesn’t show which file matters most."],
  ["The dependency map shows what relies on them", "Built from the import statements in your repository, without AI."],
  ["You get a reading order, with reasons", "Fixed rules put a file first when others depend on it and no test reaches it."],
] as const;

const DEPENDENTS = ["login.ts", "users.ts", "billing.ts", "admin.ts"];
const dependentY = (i: number) => 36 + i * 42;

/** Which of the three steps to show at this point (0 to 1) of the pinned stretch. */
export function stepAt(progress: number): 1 | 2 | 3 {
  if (progress < 0.28) return 1;
  return progress < 0.62 ? 2 : 3;
}

function File({ x, y, name, changed = false }: { x: number; y: number; name: string; changed?: boolean }) {
  return (
    <g>
      <rect x={x} y={y} width="116" height="32" rx="6" fill="#1A1F25" stroke={changed ? "#8FA8FF" : "#5E6A77"} />
      <text x={x + 12} y={y + 20.5} fill="#E7EBEF" fontSize="13" fontFamily="var(--font-mono)">
        {name}
      </text>
    </g>
  );
}

function Scene() {
  const note = { fontSize: 12, fontFamily: "var(--font-sans)" };
  return (
    <svg
      viewBox="0 0 360 306"
      role="img"
      aria-label="Example: session.ts, avatar.tsx and README.md changed. Four files depend on session.ts and no test reaches it, so it comes first."
      className="w-full"
    >
      <text x="16" y="20" fill="#96A1AD" fontSize="11" fontFamily="var(--font-mono)">
        Example pull request
      </text>
      {DEPENDENTS.map((name, i) => (
        <path
          key={name}
          className="story-line"
          pathLength="1"
          style={{ transitionDelay: `${i * 70}ms` }}
          d={`M 132 52 C 180 52, 180 ${dependentY(i) + 16}, 228 ${dependentY(i) + 16}`}
          fill="none"
          stroke="#8FA8FF"
          strokeWidth="1.5"
        />
      ))}
      {DEPENDENTS.map((name, i) => (
        <g key={name} className="story-dependent" style={{ transitionDelay: `${120 + i * 70}ms` }}>
          <File x={228} y={dependentY(i)} name={name} />
        </g>
      ))}
      <File x={16} y={36} name="session.ts" changed />
      <File x={16} y={216} name="avatar.tsx" changed />
      <File x={16} y={258} name="README.md" changed />
      <g className="story-reason">
        <text x="16" y="90" fill="#E3A949" {...note} fontWeight="600">
          Read first
        </text>
        <text x="16" y="108" fill="#96A1AD" {...note}>
          4 files depend on it,
        </text>
        <text x="16" y="124" fill="#96A1AD" {...note}>
          no test reaches it
        </text>
        <text x="146" y="236" fill="#96A1AD" {...note}>
          Also changed
        </text>
        <text x="146" y="278" fill="#96A1AD" {...note}>
          Reach unknown
        </text>
      </g>
    </svg>
  );
}

/** How a merge brief is made, played step by step while scrolling. Without scripts or motion it is one finished picture. */
export function BriefStory() {
  const section = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: section, offset: ["start start", "end end"] });

  const show = (progress: number) => {
    if (!section.current) return;
    if (window.matchMedia(PLAYS).matches) section.current.dataset.step = String(stepAt(progress));
    else delete section.current.dataset.step;
  };
  useEffect(() => show(scrollYProgress.get()), [scrollYProgress]);
  useMotionValueEvent(scrollYProgress, "change", show);

  return (
    <section ref={section} aria-labelledby="story" className="story border-b border-border">
      <div className="story-pin mx-auto grid max-w-6xl content-center items-center gap-6 px-6 py-8 lg:grid-cols-2 lg:gap-16 lg:py-14">
        <div>
          <h2 id="story" className="font-display text-4xl font-normal tracking-tight">
            From a diff to a reading order
          </h2>
          <ol className="mt-6 space-y-4 lg:mt-10 lg:space-y-8">
            {STEPS.map(([title, body]) => (
              <li key={title} className="story-step border-l-2 pl-5">
                <h3 className="font-medium lg:text-lg">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground lg:text-base">{body}</p>
              </li>
            ))}
          </ol>
        </div>
        <div className="mx-auto w-full max-w-md rounded-lg border border-border bg-[#13171C] p-3 lg:max-w-none lg:p-6">
          <Scene />
        </div>
      </div>
    </section>
  );
}
