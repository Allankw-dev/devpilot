"use client";

import { useEffect, useRef, useState } from "react";

import { AnswerText } from "@/components/answer-text";
import { FilePath } from "@/components/file-path";
import type { AskCitation, Repo } from "@/lib/api";
import { lineLink } from "@/lib/github-links";
import { cn } from "@/lib/utils";

interface Pointed {
  n: string;
  thread: string | null; // the drawn line, when the source stands beside the text
}

/** From under the mark, along the gap below its line of text, then over to the source. */
function threadBetween(box: Element, mark: Element, text: Element, source: Element): string | null {
  const at = box.getBoundingClientRect();
  const from = mark.getBoundingClientRect();
  const to = source.getBoundingClientRect();
  const edge = text.getBoundingClientRect().right - at.left;
  const x = to.left - at.left;
  if (x < edge) return null; // the sources stand below the text
  const y = from.bottom - at.top + 2;
  const end = to.top - at.top + 12;
  const bend = (x - edge) / 2;
  return `M ${from.left - at.left} ${y} H ${edge} C ${edge + bend} ${y} ${x - bend} ${end} ${x} ${end}`;
}

/**
 * An answer with its sources in the margin. Pointing at a [n], or tabbing to it, draws a thread to the lines it rests on; pointing at a
 * source leads back to the first place that uses it. Everything works without the thread: each mark and each source is a link.
 */
export function CitedText({ text, citations, repos }: { text: string; citations: AskCitation[]; repos: Map<string, Repo> }) {
  const box = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const linkOf = (c: AskCitation) => lineLink(repos.get(c.repository_id), c.path, c.start_line, c.end_line, c.commit_sha);
  const severalRepos = new Set(citations.map((c) => c.repository_id)).size > 1;

  useEffect(() => {
    if (!pointed) return;
    const clear = () => setPointed(null); // the sources stay in view while the text moves, so a drawn thread would no longer fit
    window.addEventListener("scroll", clear, { once: true, passive: true });
    return () => window.removeEventListener("scroll", clear);
  }, [pointed]);

  const follow = (e: { target: EventTarget }) => {
    const hit = (e.target as Element).closest<HTMLElement>("[data-cite], [data-source]");
    const n = hit?.dataset.cite ?? hit?.dataset.source;
    if (!hit || !n || !box.current || !words.current) return setPointed(null);
    const mark = hit.dataset.cite ? hit : words.current.querySelector(`[data-cite="${n}"]`);
    const source = box.current.querySelector(`[data-source="${n}"]`);
    setPointed({ n, thread: mark && source ? threadBetween(box.current, mark, words.current, source) : null });
  };
  const leave = () => setPointed(null);

  return (
    <div className="@container">
      <div
        ref={box}
        onPointerOver={follow}
        onPointerLeave={leave}
        onFocus={follow}
        onBlur={leave}
        className={cn("relative grid items-start gap-y-6", citations.length > 0 && "@[38rem]:grid-cols-[minmax(0,1fr)_14.5rem] @[38rem]:gap-x-6 @3xl:gap-x-10")}
      >
        <div ref={words} className="min-w-0 max-w-[72ch]">
          <AnswerText
            text={text}
            linkFor={(n) => {
              const cited = citations.find((c) => c.n === n);
              return cited ? linkOf(cited) : null;
            }}
            className="text-[0.9375rem] leading-7"
          />
        </div>
        {citations.length > 0 && (
          <section aria-label="Sources" className="min-w-0 @[38rem]:sticky @[38rem]:top-22">
            <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">Sources</h3>
            <ol className="-mx-2 space-y-0.5">
              {citations.map((c) => {
                const href = linkOf(c);
                const place = (
                  <span>
                    <FilePath path={c.path} className="text-xs" />
                    <span className="whitespace-nowrap font-mono text-xs font-medium">{`:${c.start_line}-${c.end_line}`}</span>
                  </span>
                );
                return (
                  <li
                    key={c.n}
                    data-source={c.n}
                    className={cn("flex items-baseline gap-2 rounded-md px-2 py-1.5 leading-5 transition-colors", pointed?.n === String(c.n) && "bg-primary/10")}
                  >
                    <span className="figure shrink-0 text-xs text-muted-foreground">{c.n}</span>
                    <div className="min-w-0">
                      {href ? (
                        <a href={href} target="_blank" rel="noopener noreferrer" className="rounded-sm decoration-primary hover:underline">
                          {place}
                        </a>
                      ) : (
                        place
                      )}
                      {(c.symbol || severalRepos) && (
                        <p className="text-xs leading-4 text-muted-foreground wrap-anywhere">
                          {severalRepos && <span>{c.repository}</span>}
                          {severalRepos && c.symbol && " · "}
                          {c.symbol && <span className="font-mono">{c.symbol}</span>}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        )}
        {pointed?.thread && (
          <svg aria-hidden data-thread={pointed.n} className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" fill="none">
            <path key={pointed.thread} d={pointed.thread} pathLength={1} strokeWidth={1.5} strokeLinecap="round" className="cite-thread stroke-primary" />
          </svg>
        )}
      </div>
    </div>
  );
}
