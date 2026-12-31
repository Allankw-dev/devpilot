"use client";

import { ArrowRight, FileCode } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Reach } from "@/components/code-reviews/reach";
import { FilePath } from "@/components/file-path";
import { Slab } from "@/components/ui/slab";
import type { GraphFile } from "@/lib/api";
import { fileMap, type MapSide, rowMiddle, thread } from "@/lib/file-map";
import { nameOf, parentOf } from "@/lib/file-tree";
import { dependenciesHref } from "@/lib/graph";
import { cn } from "@/lib/utils";

const ROW = 46; // px, the height of one neighbour
const GUTTER = 72; // px, what the threads cross
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const step = (i: number) => ({ "--i": i }) as React.CSSProperties;

/**
 * One file with its neighbours: what it uses on the left, what imports it on the right, a thread for each. Picking a neighbour draws the
 * map around that one. On a narrow window the sides stand under the file, each on a line of its own.
 */
export function FileMap({ repoId, file, label }: { repoId: string; file: GraphFile; label: string }) {
  const [near, setNear] = useState<string | null>(null);
  const map = fileMap(file);
  const rowsOf = (s: MapSide) => s.shown.length + (s.more > 0 ? 1 : 0);
  const height = Math.max(rowsOf(map.uses), rowsOf(map.usedBy), 4) * ROW;
  const side = { repoId, near, onNear: setNear, height };
  return (
    <Slab role="region" aria-label={`Map of ${file.path}`} className="@container p-5 sm:p-6 lg:p-7">
      <p className="mb-4 text-sm font-medium text-muted-foreground">{label}</p>
      <div className="grid gap-y-5 @xl:grid-cols-[minmax(0,1fr)_72px_minmax(12rem,1.15fr)_72px_minmax(0,1fr)] @xl:gap-y-2 @4xl:grid-cols-[minmax(0,1fr)_72px_minmax(0,1.6fr)_72px_minmax(0,1fr)]">
        <div className="self-center @xl:col-start-3 @xl:row-start-2">
          <Middle file={file} further={map.further} repoId={repoId} />
        </div>
        <SideTitle className="@xl:col-start-5 @xl:row-start-1">Imports it</SideTitle>
        <Side {...side} data={map.usedBy} empty="No other file" more="#imported-by" className="@xl:col-start-5 @xl:row-start-2" />
        <Threads data={map.usedBy} height={height} near={near} className="@xl:col-start-4 @xl:row-start-2" />
        <SideTitle className="@xl:col-start-1 @xl:row-start-1 @xl:text-right">
          It uses{map.packages > 0 && <span className="font-normal">, besides {count(map.packages, "package")}</span>}
        </SideTitle>
        <Side {...side} data={map.uses} empty="No file here" more="#imports" flip className="@xl:col-start-1 @xl:row-start-2" />
        <Threads data={map.uses} height={height} near={near} flip className="@xl:col-start-2 @xl:row-start-2" />
      </div>
    </Slab>
  );
}

function SideTitle({ className, children }: { className?: string; children: React.ReactNode }) {
  return <p className={cn("px-2.5 text-xs font-medium text-muted-foreground @max-xl:-mb-3 @max-xl:px-0", className)}>{children}</p>;
}

function Middle({ file, further, repoId }: { file: GraphFile; further: number; repoId: string }) {
  const { direct, total } = file.impact;
  return (
    <div className="arrive rounded-md bg-foreground/[0.07] p-4 ring-1 ring-primary/60 sm:p-5">
      <h3 className="leading-snug">
        <FilePath path={file.path} className="text-[0.9375rem]" />
      </h3>
      <div className="mt-3.5">
        <Reach total={total} tests={0} />
      </div>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        {total === 0 ? (
          "No other indexed file imports this one."
        ) : (
          <>
            <span className="font-medium text-foreground">{count(total, "file")}</span> could feel a change here
            {further > 0 && `: ${direct} right away, ${further} through them`}.
          </>
        )}
      </p>
      <Link
        href={`/repositories/${repoId}?tab=files&path=${encodeURIComponent(file.path)}`}
        className="mt-3 inline-flex items-center gap-1.5 rounded-sm text-xs font-medium text-primary hover:underline"
      >
        <FileCode aria-hidden className="h-3.5 w-3.5" /> Read the file
      </Link>
    </div>
  );
}

/** The neighbours on one side, centred in the height the threads are drawn for. `flip`: the side on the left. */
function Side({
  repoId,
  data,
  empty,
  more,
  near,
  onNear,
  height,
  flip = false,
  className,
}: {
  repoId: string;
  data: MapSide;
  empty: string;
  more: string;
  near: string | null;
  onNear: (path: string | null) => void;
  height: number;
  flip?: boolean;
  className?: string;
}) {
  const row = cn("flex min-w-0 flex-col justify-center rounded-md px-2.5 @xl:h-full", flip && "@xl:items-end @xl:text-right");
  if (data.shown.length === 0) return <p className={cn("self-center px-2.5 text-sm text-muted-foreground @max-xl:border-l @max-xl:border-border", flip && "@xl:text-right", className)}>{empty}</p>;
  return (
    <ul
      className={cn("flex min-w-0 flex-col justify-center @max-xl:h-auto! @max-xl:border-l @max-xl:border-border-strong @max-xl:pl-1.5", className)}
      style={{ height }}
    >
      {data.shown.map((path, i) => (
        <li key={path} className="arrive @max-xl:py-0.5" style={{ height: ROW, animationDelay: `${120 + i * 40}ms` }}>
          <Link
            href={dependenciesHref(repoId, path)}
            aria-label={path}
            title={path}
            onPointerEnter={() => onNear(path)}
            onPointerLeave={() => onNear(null)}
            onFocus={() => onNear(path)}
            onBlur={() => onNear(null)}
            className={cn(row, "h-full transition-colors hover:bg-foreground/8", near === path && "bg-foreground/8")}
          >
            <span className="max-w-full truncate font-mono text-[0.8125rem] font-medium leading-5">{nameOf(path)}</span>
            <span className="max-w-full truncate font-mono text-[0.6875rem] leading-4 text-muted-foreground">{parentOf(path) || "top folder"}</span>
          </Link>
        </li>
      ))}
      {data.more > 0 && (
        <li style={{ height: ROW }}>
          <a href={more} className={cn(row, "h-full text-xs font-medium text-primary hover:underline")}>
            <span className="inline-flex items-center gap-1">
              {data.more} more <ArrowRight aria-hidden className="h-3 w-3 rotate-90" />
            </span>
          </a>
        </li>
      )}
    </ul>
  );
}

/** The threads of one side. They draw themselves outwards; on the right a pulse then follows each once, the way a change travels. */
function Threads({ data, height, near, flip = false, className }: { data: MapSide; height: number; near: string | null; flip?: boolean; className?: string }) {
  const rows = data.shown.length + (data.more > 0 ? 1 : 0);
  return (
    <svg
      aria-hidden
      width={GUTTER}
      height={height}
      viewBox={`0 0 ${GUTTER} ${height}`}
      fill="none"
      strokeLinecap="round"
      className={cn("hidden overflow-visible @xl:block", flip && "-scale-x-100", className)}
    >
      {Array.from({ length: rows }, (_, i) => {
        const path = data.shown[i];
        const line = thread(height / 2, rowMiddle(i, rows, ROW, height), GUTTER);
        const lit = path !== undefined && near === path;
        return (
          <g key={path ?? "more"} style={step(i)}>
            <path
              d={line}
              pathLength={1}
              className={cn("map-thread transition-[stroke]", lit ? "stroke-primary" : "stroke-border-strong", path === undefined && "opacity-50")}
              strokeWidth={lit ? 2 : 1.5}
            />
            {!flip && path !== undefined && <path d={line} pathLength={1} className="map-pulse stroke-primary" strokeWidth={2.5} />}
          </g>
        );
      })}
    </svg>
  );
}
