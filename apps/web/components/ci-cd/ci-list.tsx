"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CircleDashed, ExternalLink, X } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { IconTile, Row, RowAction, RowLink, RowStatus } from "@/components/ui/row";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { ApiError, ciApi, orgApi, type CiRunRow } from "@/lib/api";
import { CATEGORY_LABEL } from "@/lib/ci-markdown";
import { ago } from "@/lib/format";
import { cancelErrorMessage } from "@/lib/cancel";
import { accessToken } from "@/lib/supabase/token";
import { useDebounced } from "@/lib/use-debounced";

const PAGE = 30;

/** Starting an analysis costs AI tokens, so it is a deliberate click, never automatic. */
export function analysisActionLabel(row: CiRunRow): "Analyze" | "Retry" | "Analyze again" | "Re-run" {
  const a = row.analysis;
  if (!a) return "Analyze";
  if (a.status === "failed") return "Retry";
  if (a.status === "cancelled") return "Analyze";
  return a.stale ? "Analyze again" : "Re-run";
}

export function conclusionTone(conclusion: string | null): "danger" | "success" | "neutral" {
  if (conclusion === "failure" || conclusion === "timed_out") return "danger";
  if (conclusion === "success") return "success";
  return "neutral";
}

function OutcomeMark({ row }: { row: CiRunRow }) {
  const tone = conclusionTone(row.conclusion);
  const Icon = tone === "danger" ? X : tone === "success" ? Check : CircleDashed;
  return (
    <IconTile tone={tone}>
      <Icon className="h-[1.125rem] w-[1.125rem]" />
    </IconTile>
  );
}

function AnalysisSummary({ row }: { row: CiRunRow }) {
  const a = row.analysis;
  if (!row.analyzable) return null;
  if (!a) return <span className="text-xs text-muted-foreground">Not analyzed</span>;
  if (a.status === "queued" || a.status === "running")
    return <span className="text-xs text-muted-foreground">{a.status === "queued" ? "Queued…" : "Reading logs…"}</span>;
  if (a.status === "failed") return <span className="text-xs text-danger">Analysis failed</span>;
  if (a.status === "cancelled") return <span className="text-xs text-muted-foreground">Analysis cancelled</span>;
  return (
    <span className="text-xs">
      <span className="font-semibold">{a.category ? CATEGORY_LABEL[a.category] : "Unclear"}</span>
      <span className="text-muted-foreground">
        {" "}
        · {a.confidence ?? "?"} confidence{a.stale && " · run changed since"}
      </span>
    </span>
  );
}

export function CiList({ orgId, canAnalyze }: { orgId: string; canAnalyze: boolean }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<"failed" | "all">("failed");
  const [repoId, setRepoId] = useState("");
  const [text, setText] = useState("");
  const q = useDebounced(text);

  const repos = useQuery({
    queryKey: ["org", orgId, "repos"],
    queryFn: async () => orgApi.repos(await accessToken(), orgId),
  });
  const list = useInfiniteQuery({
    queryKey: ["org", orgId, "ci-runs", state, repoId, q],
    queryFn: async ({ pageParam }) =>
      ciApi.list(await accessToken(), orgId, state, { repoId: repoId || undefined, q, limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.length === PAGE ? all.length * PAGE : undefined),
    refetchInterval: (query) =>
      query.state.data?.pages.flat().some((r) => r.analysis?.status === "queued" || r.analysis?.status === "running")
        ? 3000
        : false,
  });
  const start = useMutation({
    mutationFn: async (v: { row: CiRunRow; force: boolean }) =>
      ciApi.start(await accessToken(), orgId, v.row.id, v.force),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "ci-runs"] }),
  });
  const cancel = useMutation({
    mutationFn: async (row: CiRunRow) => ciApi.cancel(await accessToken(), orgId, row.id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "ci-runs"] }),
  });
  const cancelMessage = cancel.isError ? cancelErrorMessage(cancel.error) : null;
  const rows = list.data?.pages.flat() ?? [];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented
          label="Run state"
          value={state}
          onChange={setState}
          options={[
            { value: "failed", label: "Failed" },
            { value: "all", label: "All" },
          ]}
        />
        <label className="sr-only" htmlFor="ci-repo">
          Repository
        </label>
        <Select id="ci-repo" value={repoId} onChange={(e) => setRepoId(e.target.value)}>
          <option value="">All repositories</option>
          {(repos.data ?? []).map((r) => (
            <option key={r.id} value={r.id}>
              {r.full_name}
            </option>
          ))}
        </Select>
        <label className="sr-only" htmlFor="ci-search">
          Search runs
        </label>
        <Input
          id="ci-search"
          type="search"
          placeholder="Search workflow or branch"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-full sm:w-64"
        />
      </div>

      {list.isPending && (
        <Card>
          <SkeletonRows label="Loading runs…" />
        </Card>
      )}
      {list.isError && (
        <ErrorState onRetry={() => list.refetch()}>Couldn’t load CI runs.</ErrorState>
      )}
      {start.isError && (
        <ErrorState className="mb-2">{start.error instanceof ApiError ? start.error.message : "Could not start the analysis."}</ErrorState>
      )}
      {list.isSuccess && rows.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {q
            ? "No runs match your search."
            : state === "failed"
              ? "No failed runs."
              : "No CI runs yet. Sync GitHub from the Integrations page."}
        </p>
      )}

      {cancelMessage && <ErrorState className="mb-3">{cancelMessage}</ErrorState>}

      {rows.length > 0 && (
        <Card>
          <ul className="divide-y divide-border">
            {rows.map((row) => {
              const a = row.analysis;
              const active = a?.status === "queued" || a?.status === "running";
              const label = analysisActionLabel(row);
              return (
                <Row key={row.id}>
                  <OutcomeMark row={row} />
                  <div className="min-w-0 flex-1 basis-52">
                    <RowLink href={`/ci-cd/${row.id}`}>
                      {row.name ?? "Workflow"} #{row.run_number ?? "?"}
                    </RowLink>
                    {/* The red cross says "failure"; anything rarer is written out. */}
                    {row.conclusion === "failure" ? (
                      <span className="sr-only"> failure</span>
                    ) : (
                      <Badge tone={conclusionTone(row.conclusion)} className="ml-2">
                        {(row.conclusion ?? row.status ?? "unknown").replaceAll("_", " ")}
                      </Badge>
                    )}
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {row.repository} · <span className="font-mono text-[0.6875rem]">{row.branch ?? "unknown branch"}</span> · {row.event ?? "unknown event"} · {ago(row.updated_at)}
                    </p>
                  </div>
                  <RowStatus>
                    <AnalysisSummary row={row} />
                  </RowStatus>
                  <RowAction quiet={(label === "Re-run" && !active) || !row.analyzable}>
                    {row.html_url && (
                      <a
                        href={row.html_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${row.name ?? "workflow"} #${row.run_number ?? "?"} on GitHub`}
                        title="Open on GitHub"
                        className={buttonVariants({ variant: "ghost", size: "icon-sm", className: "max-sm:hidden" })}
                      >
                        <ExternalLink aria-hidden className="h-4 w-4" />
                      </a>
                    )}
                    {canAnalyze && row.analyzable && !active && (
                      <Button
                        size="sm"
                        onClick={() => start.mutate({ row, force: label === "Re-run" })}
                        disabled={start.isPending && start.variables?.row.id === row.id}
                      >
                        {label}
                      </Button>
                    )}
                    {canAnalyze && active && (
                      <Button
                        size="sm"
                        aria-label={`Cancel analysis of ${row.name ?? "workflow"} #${row.run_number ?? "?"}`}
                        onClick={() => cancel.mutate(row)}
                        disabled={cancel.isPending && cancel.variables?.id === row.id}
                      >
                        Cancel
                      </Button>
                    )}
                  </RowAction>
                </Row>
              );
            })}
          </ul>
          {list.hasNextPage && (
            <div className="border-t border-border p-3 text-center">
              <Button size="sm" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>
                {list.isFetchingNextPage ? "Loading…" : "Load more"}
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
