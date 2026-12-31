"use client";

import { memo, useState } from "react";

import { Slab } from "@/components/ui/slab";
import { type ActivityDay, dayMarks, highlights, isWeekend, longDay, shortDay, shortNumber } from "@/lib/analytics";
import { formatPercent } from "@/lib/duration";
import { cn } from "@/lib/utils";

interface Side {
  name: string;
  /** The name after a 1, where it differs. */
  one?: string;
  color: string;
  of: (d: ActivityDay) => number;
}

interface Track {
  title: string;
  up: Side;
  down: Side;
  /** The large figure and what it counts, for the whole period or for one day. */
  figure: (up: number, down: number) => { value: string; unit: string };
  empty: string;
}

const AI = "bg-primary";
const OTHER = "bg-foreground/45";

const TRACKS: Track[] = [
  {
    title: "CI runs",
    up: { name: "passed", color: "bg-success", of: (d) => d.passed },
    down: { name: "failed", color: "bg-danger", of: (d) => d.failed },
    figure: (up, down) => ({ value: up + down === 0 ? "–" : formatPercent(up / (up + down)), unit: up + down === 0 ? "no finished runs" : "passed" }),
    empty: "No finished CI runs",
  },
  {
    title: "AI work finished",
    up: { name: "reviews", one: "review", color: AI, of: (d) => d.reviews },
    down: { name: "CI analyses", one: "CI analysis", color: OTHER, of: (d) => d.ciAnalyses },
    figure: (up, down) => ({ value: (up + down).toLocaleString(), unit: up + down === 1 ? "result" : "results" }),
    empty: "No finished reviews or CI analyses",
  },
  {
    title: "AI calls",
    up: { name: "calls", one: "call", color: AI, of: (d) => d.ai?.calls ?? 0 },
    down: { name: "requests failed", one: "request failed", color: "bg-danger", of: (d) => d.ai?.failed ?? 0 },
    figure: (up) => ({ value: up.toLocaleString(), unit: "to the provider" }),
    empty: "No AI calls",
  },
  {
    title: "Tokens",
    up: { name: "sent", color: AI, of: (d) => d.ai?.sent ?? 0 },
    down: { name: "received", color: OTHER, of: (d) => d.ai?.received ?? 0 },
    figure: (up, down) => ({ value: shortNumber(up + down), unit: "tokens" }),
    empty: "No tokens used",
  },
];
/** The line stays right under the mouse, and travels when a key or a button sends it somewhere. */
const GLIDE = "transition-[translate] duration-(--time-settle) ease-(--ease-out)";
/** How much of the strip the date on the line covers: a date under the drawing makes room for it. */
const TAG_SHARE = 0.22;
const AI_TRACKS = new Set(["AI calls", "Tokens"]);

const total = (days: readonly ActivityDay[], side: Side) => days.reduce((sum, d) => sum + side.of(d), 0);
const counted = (n: number, side: Side) => (n === 1 && side.one) || side.name;
const most = (days: readonly ActivityDay[], side: Side) => Math.max(0, ...days.map(side.of));
const middleOf = (index: number, count: number) => `${((index + 0.5) / count) * 100}%`;

/** One day's bars, up and down from the same line. The whole drawing grows from that line once, from the first day to the last. */
const Bars = memo(function Bars({ days, track }: { days: ActivityDay[]; track: Track }) {
  const up = most(days, track.up);
  const down = most(days, track.down);
  // Both directions share one scale, so a bar of the same length always means the same number.
  const line = (up / (up + down || 1)) * 100;
  const step = `${Math.round(420 / days.length)}ms`;
  return (
    <div aria-hidden className="relative grid h-full" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
      <span className="absolute inset-x-0 h-px bg-border-strong/70" style={{ top: `calc(${line}% - 0.5px)` }} />
      {days.map((d, i) => {
        const bar = (side: Side, peak: number, className: string) =>
          side.of(d) > 0 && (
            <span
              className={cn("grow-up mx-auto block min-h-0.5 w-[72%] max-w-7", side.color, className)}
              style={{ height: `${(side.of(d) / peak) * 100}%`, "--i": i, "--step": step } as React.CSSProperties}
            />
          );
        return (
          <span key={d.day} className={cn("grid h-full", isWeekend(d.day) && "bg-foreground/[0.045]")} style={{ gridTemplateRows: `${line}% ${100 - line}%` }}>
            <span className="flex min-h-0 flex-col justify-end pb-px">{bar(track.up, up, "rounded-t-sm")}</span>
            <span className="flex min-h-0 flex-col justify-start pt-px">{bar(track.down, down, "origin-top rounded-b-sm")}</span>
          </span>
        );
      })}
    </div>
  );
});

function Figure({ track, days }: { track: Track; days: readonly ActivityDay[] }) {
  const up = total(days, track.up);
  const down = total(days, track.down);
  const { value, unit } = track.figure(up, down);
  return (
    <div className="figure">
      <h3 className="text-[0.8125rem] font-medium text-muted-foreground">{track.title}</h3>
      <p className="mt-1.5 flex items-baseline gap-2">
        <span className="text-[2rem] font-light leading-none tracking-[-0.02em]">{value}</span>
        <span className="text-xs text-muted-foreground">{unit}</span>
      </p>
      <p className="mt-2.5 space-y-1 text-xs">
        {[{ side: track.up, n: up }, { side: track.down, n: down }].map(({ side, n }, i) => (
          <span key={side.name} className="flex items-center gap-1.5">
            {/* The bar as it stands in the drawing: above the line or below it. */}
            <span aria-hidden className={cn("flex h-3 w-2.5 justify-center", i === 0 ? "items-start border-b border-border-strong" : "items-end border-t border-border-strong")}>
              <span className={cn("h-2.5 w-1", side.color, i === 0 ? "rounded-t-full" : "rounded-b-full")} />
            </span>
            {n.toLocaleString()} <span className="text-muted-foreground">{counted(n, side)}</span>
          </span>
        ))}
      </p>
    </div>
  );
}

/** What one day holds, in words, for people who move through the days without seeing the drawing. */
export function dayInWords(d: ActivityDay): string {
  const known = TRACKS.filter((track) => d.ai || !AI_TRACKS.has(track.title));
  const inWords = known.map((track) => `${track.title}: ${[track.up, track.down].map((side) => `${side.of(d).toLocaleString()} ${counted(side.of(d), side)}`).join(", ")}`);
  return `${longDay(d.day)}. ${inWords.join(". ")}`;
}

/**
 * The workspace's days on one strip, like the paper of a chart recorder: four tracks above each other on the same days, one line through all
 * of them, and every figure beside them follows the day it stands on.
 */
export function Recorder({ days, aiNote }: { days: ActivityDay[]; aiNote?: React.ReactNode }) {
  const [pointed, setPointed] = useState<number | null>(null);
  const [kept, setKept] = useState<number | null>(null);
  const at = pointed ?? kept;
  const day = at === null ? null : days[at];
  const shown = day ? [day] : days;
  const last = days.length - 1;

  const under = (e: React.PointerEvent<HTMLElement> | React.MouseEvent<HTMLElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    return Math.min(last, Math.max(0, Math.floor(((e.clientX - left) / (width || 1)) * days.length)));
  };
  const strip = {
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => setPointed(under(e)),
    onPointerLeave: () => setPointed(null),
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      const index = under(e);
      setKept((now) => (now === index ? null : index));
      setPointed(null);
    },
  };

  function onKeyDown(e: React.KeyboardEvent) {
    const from = kept ?? last;
    const to = { ArrowLeft: kept === null ? last : from - 1, ArrowDown: from - 1, ArrowRight: from + 1, ArrowUp: from + 1, PageDown: from - 7, PageUp: from + 7, Home: 0, End: last }[e.key];
    if (to === undefined && e.key !== "Escape") return;
    e.preventDefault();
    setPointed(null);
    setKept(to === undefined ? null : Math.min(last, Math.max(0, to)));
  }

  return (
    <Slab role="region" aria-label="Day by day">
      <header className="flex min-h-14 flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 pb-1 pt-4 sm:px-6">
        <h2 className="font-medium sm:text-lg tracking-[-0.01em]">{day ? longDay(day.day) : `The last ${days.length} days`}</h2>
        {kept === null ? (
          <p className="text-xs text-muted-foreground max-sm:hidden">Point at a day to read it. Click to keep it.</p>
        ) : (
          <button type="button" onClick={() => setKept(null)} className="press -mr-2 h-8 rounded-md px-2 text-xs font-medium text-primary hover:bg-foreground/8">
            All {days.length} days
          </button>
        )}
      </header>

      {TRACKS.map((track) => {
        const missing = AI_TRACKS.has(track.title) && days.some((d) => d.ai === null);
        const nothing = !missing && total(days, track.up) + total(days, track.down) === 0;
        const peak = Math.max(most(days, track.up), most(days, track.down));
        return (
          <section key={track.title} aria-label={track.title} className="grid gap-x-6 border-t border-border px-5 sm:px-6 md:grid-cols-[13rem_minmax(0,1fr)]">
            {missing ? (
              <div className="py-5 text-sm md:col-span-2">
                <h3 className="text-[0.8125rem] font-medium text-muted-foreground">{track.title}</h3>
                <div className="mt-2">{aiNote}</div>
              </div>
            ) : (
              <>
                <div className="pb-3 pt-4 md:pb-4">
                  <Figure track={track} days={shown} />
                </div>
                <div className="relative h-28 cursor-crosshair overflow-x-clip touch-pan-y md:h-auto" data-strip={track.title} {...(nothing ? {} : strip)}>
                  {nothing ? (
                    <p className="flex h-full items-center text-sm text-muted-foreground">
                      {track.empty} in these {days.length} days.
                    </p>
                  ) : (
                    <>
                      <div className="absolute inset-0 pb-3 pt-6">
                        <Bars key={`${days[0].day}-${days.length}`} days={days} track={track} />
                      </div>
                      <span aria-hidden className="figure absolute left-0 top-1.5 text-[0.6875rem] leading-4 text-muted-foreground">
                        tallest bar: {shortNumber(peak)}
                      </span>
                    </>
                  )}
                  {at !== null && <Cursor at={at} count={days.length} glides={pointed === null} />}
                </div>
              </>
            )}
          </section>
        );
      })}

      <div className="grid gap-x-6 border-t border-border px-5 sm:px-6 md:grid-cols-[13rem_minmax(0,1fr)]">
        <p className="hidden py-3 text-xs text-muted-foreground md:block">Days end at midnight UTC. Weekends are shaded.</p>
        <div
          role="slider"
          tabIndex={0}
          aria-label="Day"
          aria-valuemin={1}
          aria-valuemax={days.length}
          aria-valuenow={(kept ?? last) + 1}
          aria-valuetext={kept === null ? `All ${days.length} days. Use the arrow keys to read one day.` : dayInWords(days[kept])}
          onKeyDown={onKeyDown}
          {...strip}
          className="figure relative h-11 cursor-crosshair overflow-x-clip touch-pan-y text-xs text-muted-foreground focus-visible:-outline-offset-2"
        >
          {dayMarks(days).map(({ index, label }) => (
            <span
              key={index}
              aria-hidden
              className={cn(
                "absolute top-0 flex -translate-x-1/2 flex-col items-center gap-1 transition-opacity duration-(--time-quick)",
                at !== null && Math.abs(at - index) < days.length * TAG_SHARE && "opacity-0",
              )}
              style={{ left: middleOf(index, days.length) }}
            >
              <span className="h-1.5 w-px bg-border-strong" />
              <span className="whitespace-nowrap">{label}</span>
            </span>
          ))}
          {day && at !== null && (
            <span aria-hidden className={cn("pointer-events-none absolute inset-0 flex", pointed === null && GLIDE)} // Under the line, but never past the edges: the tag of the first and the last day stays whole.
              style={{ translate: `clamp(2rem, ${middleOf(at, days.length)}, 100% - 2rem)` }}
            >
              <span className="mt-1 h-6 w-16 shrink-0 -translate-x-1/2 whitespace-nowrap rounded-sm bg-foreground text-center text-xs font-medium leading-6 text-sidebar">
                {shortDay(day.day)}
              </span>
            </span>
          )}
        </div>
      </div>

      <WorthALook days={days} kept={kept} onPick={(index) => setKept(index)} />
    </Slab>
  );
}

function Cursor({ at, count, glides }: { at: number; count: number; glides: boolean }) {
  return (
    <span aria-hidden className={cn("pointer-events-none absolute inset-0", glides && GLIDE)} style={{ translate: middleOf(at, count) }}>
      <span className="absolute inset-y-0 left-0 w-px bg-foreground" />
      <span className="absolute inset-y-0 left-0 -translate-x-1/2 bg-foreground/10" style={{ width: `${100 / count}%` }} />
    </span>
  );
}

/** Three days that stand out. Picking one puts the line on it. */
function WorthALook({ days, kept, onPick }: { days: ActivityDay[]; kept: number | null; onPick: (index: number) => void }) {
  const found = highlights(days);
  if (found.length === 0) return null;
  return (
    <ul className="grid border-t border-border max-sm:divide-y max-sm:divide-border sm:auto-cols-fr sm:grid-flow-col sm:divide-x sm:divide-border">
      {found.map((h) => (
        <li key={h.name}>
          <button
            type="button"
            aria-pressed={kept === h.index}
            onClick={() => onPick(h.index)}
            className="group flex h-full w-full flex-col gap-0.5 px-5 py-3.5 text-left transition-colors hover:bg-foreground/5 focus-visible:-outline-offset-2 aria-pressed:bg-foreground/8 sm:px-6"
          >
            <span className="text-xs text-muted-foreground">{h.name}</span>
            <span className="figure text-sm font-medium">
              {shortDay(days[h.index].day)} <span className="font-normal text-muted-foreground">{h.fact}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
