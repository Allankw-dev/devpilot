import type { PullRequestRow, Repo } from "@/lib/api";

/** One thing worth a look, with the reason. */
export interface Attention {
  id: string;
  kind: "findings" | "ci" | "review-failed" | "changed" | "unreviewed";
  title: string;
  where: string;
  reason: string;
  href: string;
  updatedAt: string | null;
  pull?: PullRequestRow;
}

const ORDER: Attention["kind"][] = ["findings", "ci", "review-failed", "changed", "unreviewed"];

function fromPull(pull: PullRequestRow): Attention | null {
  const { review } = pull;
  const item = (kind: Attention["kind"], reason: string): Attention => ({
    id: pull.id,
    kind,
    title: pull.title,
    where: `${pull.repository} #${pull.number}`,
    reason,
    href: `/code-reviews/${pull.id}`,
    updatedAt: pull.updated_at,
    pull,
  });
  if (review?.status === "queued" || review?.status === "running") return null;
  if (review?.status === "ready" && review.serious_findings > 0) {
    const { serious_findings: serious } = review;
    return item("findings", serious === 1 ? "1 serious finding is open" : `${serious} serious findings are open`);
  }
  if (pull.draft) return null;
  if (review?.status === "failed") return item("review-failed", "The AI review failed");
  if (review?.status === "ready") return review.stale ? item("changed", "Changed since its review") : null;
  return item("unreviewed", "Not reviewed yet");
}

function fromRepo(repo: Repo): Attention | null {
  if (repo.archived || repo.ci !== "failing") return null;
  return {
    id: repo.id,
    kind: "ci",
    title: `CI is failing on ${repo.default_branch ?? "the default branch"}`,
    where: repo.full_name,
    reason: "Its newest finished run failed",
    href: "/ci-cd",
    updatedAt: repo.pushed_at,
  };
}

/**
 * What to look at first, by fixed rules, like the merge brief: serious findings, a broken default branch, a review that failed, a change
 * after the review, then what nobody reviewed. Within a group the newest comes first. Drafts count only for serious findings.
 */
export function whatNeedsYou(pulls: PullRequestRow[], repos: Repo[]): Attention[] {
  const items = [...pulls.map(fromPull), ...repos.map(fromRepo)].filter((item) => item !== null);
  const newest = (item: Attention) => (item.updatedAt ? new Date(item.updatedAt).getTime() : 0);
  return items.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || newest(b) - newest(a));
}
