import { Check, ChevronRight, CircleDashed, CircleDot, GitPullRequest, LoaderCircle, X } from "lucide-react";
import Link from "next/link";

import { Card } from "@/components/ui/card";
import { Facts } from "@/components/ui/facts";
import { IconTile } from "@/components/ui/row";
import type { CiState, Repo } from "@/lib/api";
import { ago } from "@/lib/format";
import { CI_LABEL } from "@/lib/labels";
import { cn } from "@/lib/utils";

const CI_ICON: Record<CiState, typeof X> = { passing: Check, failing: X, running: LoaderCircle, other: CircleDashed, none: CircleDashed };

/** How the repository stands: its default branch, what is open, and a few facts. */
export function RepoStanding({ repo }: { repo: Repo }) {
  const { text, tone } = CI_LABEL[repo.ci];
  const Icon = CI_ICON[repo.ci];
  const base = `/repositories/${repo.id}?tab=`;
  return (
    <Card>
      <div className="flex items-center gap-4 px-5 py-5">
        <IconTile tone={tone} className="h-11 w-11">
          <Icon className={cn("h-5.5 w-5.5", repo.ci === "running" && "motion-safe:animate-spin")} />
        </IconTile>
        <div className="min-w-0">
          <p className={cn("text-xl font-medium leading-6 tracking-[-0.01em]", tone === "danger" && "text-danger", tone === "success" && "text-success")}>{text}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">CI on the default branch</p>
        </div>
      </div>
      <nav aria-label="What is open" className="border-t border-border p-2">
        <Open href={`${base}pulls`} icon={GitPullRequest} n={repo.open_pull_requests} what="pull request" />
        <Open href={`${base}issues`} icon={CircleDot} n={repo.open_issues} what="issue" />
        {repo.ci === "failing" && <Open href="/ci-cd" icon={X} what="See the failed runs" />}
      </nav>
      <Facts
        facts={[
          ["Default branch", <span key="b" className="font-mono text-xs">{repo.default_branch ?? "n/a"}</span>],
          ["Main language", repo.language ?? "n/a"],
          ["Last commit", ago(repo.last_commit_at)],
          ["Last push", ago(repo.pushed_at)],
        ]}
      />
    </Card>
  );
}

function Open({ href, icon: Icon, n, what }: { href: string; icon: typeof X; n?: number; what: string }) {
  return (
    <Link href={href} className="group flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors hover:bg-foreground/5">
      <Icon aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
      <span className="flex-1">{n === undefined ? what : `${n} open ${what}${n === 1 ? "" : "s"}`}</span>
      <ChevronRight aria-hidden className="h-4 w-4 text-muted-foreground transition-transform duration-(--time-quick) group-hover:translate-x-0.5" />
    </Link>
  );
}
