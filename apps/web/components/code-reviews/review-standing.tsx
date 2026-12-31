"use client";

import { LoaderCircle } from "lucide-react";

import { SeverityMark } from "@/components/severity-badge";
import { Card } from "@/components/ui/card";
import { Facts } from "@/components/ui/facts";
import type { Finding, PullRequestRow, Review } from "@/lib/api";
import { bySeverity, findingAnchor, openFindings } from "@/lib/findings";
import { ago } from "@/lib/format";
import { useSectionInView } from "@/lib/use-section-in-view";
import { cn } from "@/lib/utils";

const LISTED = 8; // findings under "AI review"
const RISK = {
  low: { bars: 1, word: "Low risk", color: "text-foreground" },
  medium: { bars: 2, word: "Medium risk", color: "text-warning" },
  high: { bars: 3, word: "High risk", color: "text-danger" },
} as const;

export const SECTIONS = { brief: "merge-brief", review: "ai-review", impact: "impact", files: "changed-files" } as const;

/** One to three bars that grow once. Low risk isn't green: a review never says that a change is safe. */
function Gauge({ bars, color }: { bars: number; color: string }) {
  return (
    <span aria-hidden className={cn("flex h-11 items-end gap-1", color)}>
      {["h-4", "h-7", "h-11"].map((height, i) => (
        <span
          key={height}
          className={cn("grow-up w-2.5 rounded-[3px] bg-current", height, i >= bars && "opacity-20")}
          style={{ "--i": i } as React.CSSProperties}
        />
      ))}
    </span>
  );
}

const WAITING: Record<string, { title: string; text: string }> = {
  none: { title: "Not reviewed", text: "No AI review has read this change yet." },
  queued: { title: "Queued", text: "The review is waiting to start." },
  running: { title: "Reviewing", text: "The findings appear on this page when it is done." },
  failed: { title: "Review failed", text: "The reason is under AI review." },
  cancelled: { title: "Review cancelled", text: "Nothing was kept from it." },
  unread: { title: "Not reviewed", text: "There was no file it could read." },
};

function Verdict({ row }: { row: PullRequestRow }) {
  const { review } = row;
  if (review?.status === "ready" && review.risk) {
    const { bars, word, color } = RISK[review.risk];
    const { open_findings: open, serious_findings: serious } = review;
    return (
      <div className="flex items-end gap-4">
        <Gauge bars={bars} color={color} />
        <div className="min-w-0">
          <p className={cn("text-xl font-medium leading-6 tracking-[-0.01em]", color)}>{word}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {open} open {open === 1 ? "finding" : "findings"}
            {serious > 0 && `, ${serious} serious`}
          </p>
        </div>
      </div>
    );
  }
  const state = !review ? "none" : review.status === "ready" ? "unread" : review.status;
  const { title, text } = WAITING[state];
  return (
    <div>
      <p className={cn("flex items-center gap-2 text-xl font-medium leading-6 tracking-[-0.01em]", state === "failed" && "text-danger")}>
        {(state === "running" || state === "queued") && <LoaderCircle aria-hidden className="h-4.5 w-4.5 text-primary motion-safe:animate-spin" />}
        {title}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">{text}</p>
    </div>
  );
}

function Outline({ findings }: { findings: Finding[] }) {
  const listed = findings.slice(0, LISTED);
  const parts = [
    { id: SECTIONS.brief, label: "Merge brief" },
    { id: SECTIONS.review, label: "AI review" },
    ...listed.map((f) => ({ id: findingAnchor(f.id), label: f.title, finding: f })),
    { id: SECTIONS.impact, label: "Impact" },
    { id: SECTIONS.files, label: "Changed files" },
  ];
  const current = useSectionInView(parts.map((p) => p.id)) ?? SECTIONS.brief;
  return (
    <nav aria-label="On this page" className="border-t border-border p-2 max-xl:hidden">
      <ul>
        {parts.map((p) => {
          const finding = "finding" in p ? p.finding : undefined;
          return (
            <li key={p.id}>
              <a
                href={`#${p.id}`}
                aria-current={current === p.id ? "location" : undefined}
                className={cn(
                  "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-foreground/5",
                  finding && "pl-6 text-[0.8125rem]",
                  current === p.id ? "bg-foreground/6 font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                {finding && <SeverityMark severity={finding.severity} />}
                <span className="truncate">{p.label}</span>
              </a>
            </li>
          );
        })}
        {findings.length > LISTED && <li className="py-1 pl-6 text-xs text-muted-foreground">and {findings.length - LISTED} more</li>}
      </ul>
    </nav>
  );
}

/** How the review stands, and the way around the page. It follows along on a wide window and comes first on a small one. */
export function ReviewStanding({ row, review }: { row: PullRequestRow; review?: Review }) {
  const ready = row.review?.status === "ready" && review?.status === "ready";
  return (
    <Card>
      <div className="px-5 py-5">
        <Verdict row={row} />
        {row.review?.stale && <p className="mt-3 text-sm text-warning">The change is newer than this review.</p>}
      </div>
      {ready && (
        <Facts
          facts={[
            ["Files read", `${review.files_reviewed} of ${review.files_total}`],
            ["Commit", review.head_sha && <span className="font-mono text-xs">{review.head_sha.slice(0, 7)}</span>],
            ["Finished", review.finished_at && ago(review.finished_at)],
            ["Started", review.automatic ? "automatically" : "by a person"],
          ]}
        />
      )}
      <Outline findings={ready ? bySeverity(openFindings(review.findings)) : []} />
    </Card>
  );
}
