"use client";

import { TriangleAlert, X } from "lucide-react";
import type { ReactNode } from "react";

import { AnswerText } from "@/components/answer-text";
import { FilePath } from "@/components/file-path";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import type { AskCitation, Repo } from "@/lib/api";
import { lineLink } from "@/lib/github-links";
import { cn } from "@/lib/utils";

/** The parts a plan, a test draft and a documentation draft have in common. */

type LinkFor = (n: number) => string | null;

/** Where a [n] in the text leads: the cited lines on GitHub. */
export function citationLinks(repo: Repo, citations: AskCitation[]): LinkFor {
  return (n) => {
    const c = citations.find((x) => x.n === n);
    return c ? lineLink(repo, c.path, c.start_line, c.end_line, c.commit_sha) : null;
  };
}

/** "2 lines of the file looked like a credential and were not sent to the AI." */
export function heldBack(lines: number, of: string, then: { one: string; many: string }): string {
  return `${lines} ${lines === 1 ? "line" : "lines"} of the ${of} looked like a credential and ${lines === 1 ? then.one : then.many}.`;
}
export const NOT_SENT = { one: "was not sent to the AI", many: "were not sent to the AI" };
export const HIDDEN = { one: "is hidden", many: "are hidden" };

export function DraftFrame({
  label,
  confidence,
  basis,
  check,
  notes = [],
  repo,
  citations,
  caution,
  markdown,
  onClose,
  children,
}: {
  label: string;
  confidence: "high" | "medium" | "low";
  basis: string;
  check?: { title: string; items: ReactNode[] };
  notes?: string[];
  repo: Repo;
  citations: AskCitation[];
  caution: string;
  markdown: () => string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <article className="arrive min-w-0 overflow-clip rounded-md border border-border-strong/60 bg-card" aria-label={label}>
      <div className="flex items-start gap-3 border-b border-border py-2 pl-4 pr-2 text-xs text-muted-foreground">
        <div className="flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-0.5 self-center">
          <span>
            {/* The model's own guess, so never green: nothing here was checked by a person or a test. */}
            Confidence: <span className={cn("font-medium", confidence === "low" ? "text-warning" : "text-foreground")}>{confidence}</span>
          </span>
          <span className="min-w-0">{basis}</span>
        </div>
        <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label="Close">
          <X aria-hidden className="h-4 w-4" />
        </Button>
      </div>

      {check && check.items.length > 0 && (
        <section aria-label={check.title} className="flex gap-3 border-b border-border bg-warning/10 px-4 py-3">
          <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <div className="min-w-0">
            <h3 className="text-sm font-medium">{check.title}</h3>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-xs leading-relaxed">
              {check.items.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <div className="space-y-6 px-4 py-4">
        {children}
        {notes.length > 0 && (
          <ul className="space-y-1 text-xs leading-relaxed text-muted-foreground">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
        {citations.length > 0 && <Sources repo={repo} citations={citations} />}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border bg-foreground/[0.025] px-4 py-2.5">
        <p className="min-w-0 flex-1 basis-64 text-xs leading-relaxed text-muted-foreground">{caution}</p>
        <CopyButton text={markdown}>Copy as Markdown</CopyButton>
      </div>
    </article>
  );
}

export function DraftSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

export function TextList({ title, items, linkFor }: { title: string; items: string[]; linkFor: LinkFor }) {
  if (items.length === 0) return null;
  return (
    <DraftSection title={title}>
      <ul className="max-w-[72ch] list-disc space-y-1.5 pl-4 marker:text-muted-foreground">
        {items.map((item, i) => (
          <li key={i}>
            <AnswerText text={item} linkFor={linkFor} />
          </li>
        ))}
      </ul>
    </DraftSection>
  );
}

/** Text to copy out: shown as written, never run or rendered. */
export function CodeBox({ head, copy, warn = false, tall = false, children }: { head: ReactNode; copy: ReactNode; warn?: boolean; tall?: boolean; children: string }) {
  return (
    <div className={cn("overflow-clip rounded-md border bg-foreground/[0.025]", warn ? "border-warning" : "border-border")}>
      <div className="flex items-center justify-between gap-3 border-b border-border py-1.5 pl-3 pr-1.5 text-xs text-muted-foreground">
        <span className="min-w-0">{head}</span>
        {copy}
      </div>
      <pre tabIndex={0} className={cn("max-w-full overflow-auto px-3 py-2.5 font-mono text-xs leading-5", tall ? "max-h-[32rem]" : "max-h-64")}>
        <code>{children}</code>
      </pre>
    </div>
  );
}

function Sources({ repo, citations }: { repo: Repo; citations: AskCitation[] }) {
  return (
    <DraftSection title="Sources">
      <ol className="space-y-1.5">
        {citations.map((c) => {
          const href = lineLink(repo, c.path, c.start_line, c.end_line, c.commit_sha);
          const place = <FilePath path={`${c.path}:${c.start_line}-${c.end_line}`} />;
          return (
            <li key={c.n} className="flex items-baseline gap-2.5 leading-5">
              <span className="figure w-6 shrink-0 text-right text-xs text-muted-foreground">[{c.n}]</span>
              <span className="min-w-0">
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer" className="rounded-sm decoration-primary hover:underline">
                    {place}
                  </a>
                ) : (
                  place
                )}
                {c.symbol && <span className="ml-2 font-mono text-xs text-muted-foreground wrap-anywhere">{c.symbol}</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </DraftSection>
  );
}

export function Names({ names }: { names: string[] }) {
  return names.map((name, i) => (
    <span key={`${name}-${i}`}>
      {i > 0 && ", "}
      <code className="font-mono wrap-anywhere">{name}</code>
    </span>
  ));
}
