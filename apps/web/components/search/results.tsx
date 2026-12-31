"use client";

import { ExternalLink, FileCode, Waypoints } from "lucide-react";
import Link from "next/link";
import { useLayoutEffect, useMemo, useRef } from "react";

import { FilePath } from "@/components/file-path";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import type { Repo, SearchHit } from "@/lib/api";
import { linesOf, markWords, shortNames } from "@/lib/code-search";
import { lineLink } from "@/lib/github-links";
import { dependenciesHref, isMapped } from "@/lib/graph";
import { cn } from "@/lib/utils";

const range = (hit: SearchHit) => `${hit.start_line}-${hit.end_line}`;

/**
 * What was found, closest first, with the code of the chosen one: beside the list on a wide window, under its row on a smaller one. Up and
 * down move through the list.
 */
export function Results({
  hits,
  repos,
  words,
  selected,
  onSelect,
  onNear,
}: {
  hits: SearchHit[];
  repos: Map<string, Repo>;
  words: string[];
  selected: number;
  onSelect: (index: number) => void;
  onNear: (index: number | null) => void;
}) {
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const shown = useRef(selected);
  const severalRepos = new Set(hits.map((h) => h.repository_id)).size > 1;

  // On a small window the code of the row before folds away and moves the new row; keep that one in sight.
  useLayoutEffect(() => {
    if (shown.current === selected) return;
    shown.current = selected;
    rows.current[selected]?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);

  const move = (e: React.KeyboardEvent, from: number) => {
    const to = { ArrowDown: from + 1, ArrowUp: from - 1, Home: 0, End: hits.length - 1 }[e.key];
    if (to === undefined || !hits[to]) return;
    e.preventDefault();
    onSelect(to);
    rows.current[to]?.focus({ preventScroll: true });
  };

  return (
    <ol
      aria-label="Results, closest first"
      onPointerLeave={() => onNear(null)}
      style={{ gridTemplateRows: `repeat(${hits.length}, auto) 1fr` }}
      className="grid grid-cols-1 items-start gap-x-6 xl:grid-cols-[20rem_minmax(0,1fr)]"
    >
      {hits.map((hit, i) => {
        const current = i === selected;
        return (
          <li key={`${hit.repository_id} ${hit.path} ${hit.start_line}`} className="contents">
            <button
              ref={(row) => {
                rows.current[i] = row;
              }}
              type="button"
              aria-current={current ? "true" : undefined}
              onClick={() => onSelect(i)}
              onKeyDown={(e) => move(e, i)}
              onPointerEnter={() => onNear(i)}
              onFocus={() => onNear(i)}
              onBlur={() => onNear(null)}
              style={{ animationDelay: `${i * 30}ms` }}
              className={cn(
                "arrive flex w-full scroll-mb-4 scroll-mt-20 items-baseline gap-3 rounded-md px-3 py-2.5 text-left transition-colors hover:bg-foreground/[0.05] focus-visible:-outline-offset-2 xl:col-start-1",
                current && "bg-primary/10 hover:bg-primary/10",
              )}
            >
              <span className={cn("figure w-4 shrink-0 text-right text-xs", current ? "font-medium text-primary" : "text-muted-foreground")}>{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block leading-5">
                  <FilePath path={hit.path} />
                </span>
                <span className="mt-0.5 block text-xs leading-[1.125rem] text-muted-foreground wrap-anywhere">
                  <span className="figure whitespace-nowrap">lines {range(hit)}</span>
                  {hit.symbol && (
                    <>
                      {" · "}
                      <span className="font-mono">{shortNames(hit.symbol)}</span>
                    </>
                  )}
                  {severalRepos && ` · ${hit.repository}`}
                </span>
              </span>
            </button>
            {current && <Found hit={hit} repo={repos.get(hit.repository_id)} words={words} />}
          </li>
        );
      })}
    </ol>
  );
}

/** The lines that were found, numbered as in their file. */
function Found({ hit, repo, words }: { hit: SearchHit; repo: Repo | undefined; words: string[] }) {
  const { lines, missing } = useMemo(() => linesOf(hit), [hit]);
  const marked = useMemo(() => lines.map((line) => markWords(line, words)), [lines, words]);
  const github = lineLink(repo, hit.path, hit.start_line, hit.end_line, hit.commit_sha);
  return (
    <Card
      role="region"
      aria-label={`${hit.path}, lines ${range(hit)}`}
      className="arrive mb-3 mt-1 min-w-0 xl:sticky xl:top-22 xl:col-start-2 xl:row-span-full xl:row-start-1 xl:my-0"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-b border-border px-4 py-3">
        {/* On a smaller window its row stands right above and says the same. */}
        <h2 className="min-w-0 flex-1 basis-56 leading-5 max-xl:sr-only">
          <FilePath path={hit.path} />
          <span className="block text-xs font-normal text-muted-foreground">{hit.repository}</span>
        </h2>
        <span className="flex flex-wrap gap-2">
          <CopyButton text={() => lines.join("\n")}>Copy</CopyButton>
          {repo && (
            <Link href={`/repositories/${repo.id}?tab=files&path=${encodeURIComponent(hit.path)}`} className={buttonVariants({ size: "sm" })}>
              <FileCode aria-hidden className="h-3.5 w-3.5" /> Whole file
            </Link>
          )}
          {repo && isMapped(repo, hit.language) && (
            <Link href={dependenciesHref(repo.id, hit.path)} className={buttonVariants({ size: "sm" })}>
              <Waypoints aria-hidden className="h-3.5 w-3.5" /> Its map
            </Link>
          )}
          {github && (
            <a href={github} target="_blank" rel="noopener noreferrer" className={buttonVariants({ size: "sm" })}>
              GitHub <ExternalLink aria-hidden className="h-3.5 w-3.5" />
            </a>
          )}
        </span>
      </div>
      {hit.also_in.length > 0 && (
        <p className="border-b border-border px-4 py-2.5 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
          The same code is also in <span className="font-mono text-foreground">{hit.also_in.join(", ")}</span>
        </p>
      )}
      <div tabIndex={0} role="group" aria-label="Code" className="max-h-[70dvh] overflow-auto overscroll-x-contain py-2 focus-visible:-outline-offset-2 xl:max-h-[calc(100dvh-15rem)]">
        <table role="presentation" className="w-full border-collapse font-mono text-xs leading-5">
          <tbody>
            {marked.map((pieces, i) => (
              <tr key={i} className="hover:bg-foreground/[0.035]">
                <td className="w-12 select-none pl-4 pr-3 text-right align-top text-muted-foreground">{hit.start_line + i}</td>
                <td className="whitespace-pre px-2 pr-4">
                  {pieces.map((piece, k) =>
                    piece.marked ? (
                      <mark key={k} className="rounded-sm bg-primary/15 font-medium text-inherit">
                        {piece.text}
                      </mark>
                    ) : (
                      piece.text
                    ),
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {missing > 0 && (
        <p className="border-t border-border bg-foreground/[0.025] px-4 py-2.5 text-xs text-muted-foreground">
          {missing} more {missing === 1 ? "line belongs" : "lines belong"} to this. Open the whole file to read {missing === 1 ? "it" : "them"}.
        </p>
      )}
    </Card>
  );
}
