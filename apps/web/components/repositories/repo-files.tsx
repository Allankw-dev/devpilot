"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { File, Folder, GitBranch, Lock } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { DocDraftView } from "@/components/repositories/doc-draft";
import { TestDraftView } from "@/components/repositories/test-draft";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { ApiError, docDraftApi, repoApi, testDraftApi, type Repo, type RepoFile, type TreeEntry } from "@/lib/api";
import { canDraftDocs } from "@/lib/doc-draft";
import { childrenOf, crumbs, findFiles, formatSize, nameOf, parentOf } from "@/lib/file-tree";
import { accessToken } from "@/lib/supabase/token";
import { canDraftTests } from "@/lib/test-draft";

const WITHHELD = "[line withheld: looked like a credential]";
const STALE = 5 * 60_000;

function errorText(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

/**
 * Browse the repository's default branch, read live from GitHub (never stored). Folders and
 * files come from one tree request; a file's text is fetched when it is opened. Everything is
 * rendered as text; credential-looking lines arrive already withheld.
 */
export function RepoFiles({ orgId, repo, canBrowse }: { orgId: string; repo: Repo; canBrowse: boolean }) {
  const path = (useSearchParams().get("path") ?? "").replace(/^\/+|\/+$/g, "");
  const base = `/repositories/${repo.id}?tab=files`;
  const hrefFor = (p: string) => (p ? `${base}&path=${encodeURIComponent(p)}` : base);

  const tree = useQuery({
    queryKey: ["org", orgId, "repo", repo.id, "tree"],
    queryFn: async () => repoApi.tree(await accessToken(), orgId, repo.id),
    enabled: canBrowse,
    staleTime: STALE,
  });

  if (!canBrowse)
    return <EmptyState title="Members can browse files">Ask an admin for member access to read this repository’s files here.</EmptyState>;
  if (tree.isPending) return <LoadingState>Reading the file list from GitHub…</LoadingState>;
  if (tree.isError)
    return <ErrorState onRetry={() => tree.refetch()}>{errorText(tree.error, "Couldn’t load the files.")}</ErrorState>;

  const entries = tree.data.entries;
  const here = path ? entries.find((e) => e.path === path) : undefined;
  if (path && !here)
    return (
      <ErrorState>
        No file or folder called <span className="font-mono">{path}</span> on {tree.data.ref}.{" "}
        <Link href={base} className="text-primary hover:underline">
          Go to the top
        </Link>
      </ErrorState>
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Breadcrumb path={path} hrefFor={hrefFor} root={repo.full_name.split("/")[1] ?? repo.full_name} />
        <span className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground">
          <GitBranch className="h-3.5 w-3.5" aria-hidden /> {tree.data.ref}
        </span>
      </div>
      {tree.data.truncated && (
        <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
          This repository has more files than GitHub lists at once, so some are missing here. Open it on GitHub to see them all.
        </p>
      )}
      {here?.type === "file" ? (
        <FileView orgId={orgId} repo={repo} entry={here} />
      ) : (
        <>
          {!path && <GoToFile entries={entries} hrefFor={hrefFor} />}
          <Listing entries={childrenOf(entries, path)} parent={path ? parentOf(path) : null} hrefFor={hrefFor} />
        </>
      )}
    </div>
  );
}

function Breadcrumb({ path, hrefFor, root }: { path: string; hrefFor: (p: string) => string; root: string }) {
  const parts = crumbs(path);
  return (
    <nav aria-label="File path" className="flex flex-wrap items-center gap-1 font-mono text-sm">
      {parts.length === 0 ? (
        <span className="font-medium">{root}</span>
      ) : (
        <Link href={hrefFor("")} className="text-primary hover:underline">
          {root}
        </Link>
      )}
      {parts.map((c, i) => (
        <span key={c.path} className="flex items-center gap-1">
          <span className="text-muted-foreground">/</span>
          {i === parts.length - 1 ? (
            <span className="font-medium" aria-current="page">
              {c.name}
            </span>
          ) : (
            <Link href={hrefFor(c.path)} className="text-primary hover:underline">
              {c.name}
            </Link>
          )}
        </span>
      ))}
    </nav>
  );
}

function GoToFile({ entries, hrefFor }: { entries: TreeEntry[]; hrefFor: (p: string) => string }) {
  const [filter, setFilter] = useState("");
  const found = findFiles(entries, filter);
  return (
    <div>
      <label className="block text-sm">
        <span className="mb-1 block text-xs text-muted-foreground">Go to file</span>
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Type part of a path, like auth.py"
          className="font-mono"
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      {filter.trim() && (
        <Card className="mt-2">
          {found.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">No file path contains that.</p>
          ) : (
            <ul className="divide-y divide-border">
              {found.map((e) => (
                <li key={e.path}>
                  <Link href={hrefFor(e.path)} className="block px-4 py-1.5 font-mono text-xs text-primary hover:bg-muted">
                    {e.path}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}

function Listing({ entries, parent, hrefFor }: { entries: TreeEntry[]; parent: string | null; hrefFor: (p: string) => string }) {
  return (
    <Card>
      <ul className="divide-y divide-border text-sm">
        {parent !== null && (
          <li>
            <Link href={hrefFor(parent)} className="block px-4 py-2 font-mono text-muted-foreground hover:bg-muted">
              ..
            </Link>
          </li>
        )}
        {entries.length === 0 && <li className="px-4 py-3 text-muted-foreground">This folder is empty.</li>}
        {entries.map((e) => (
          <li key={e.path} className="flex items-center gap-2 px-4 py-2 hover:bg-muted">
            {e.type === "dir" ? (
              <Folder className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            ) : e.secret ? (
              <Lock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            ) : (
              <File className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            )}
            {e.type === "submodule" ? (
              <span className="font-mono">
                {nameOf(e.path)} <span className="text-xs text-muted-foreground">submodule</span>
              </span>
            ) : (
              <Link href={hrefFor(e.path)} className="min-w-0 flex-1 truncate font-mono text-primary hover:underline">
                {nameOf(e.path)}
              </Link>
            )}
            {e.secret && <span className="text-xs text-muted-foreground">not shown</span>}
            {e.type === "file" && <span className="ml-auto text-xs text-muted-foreground">{formatSize(e.size)}</span>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

const NOT_SHOWN: Record<NonNullable<RepoFile["not_shown"]>, string> = {
  secret_file: "This file’s name says it usually holds credentials, so DevPilot never reads or shows it.",
  binary: "This is a binary file, so there is no text to show.",
  too_large: "This file is too large to show here.",
};

function FileView({ orgId, repo, entry }: { orgId: string; repo: Repo; entry: TreeEntry }) {
  const repoId = repo.id;
  // One draft at a time, for this file: starting one clears the other. Nothing is saved, so
  // closing a draft is final.
  const draft = useMutation({
    mutationFn: async () => testDraftApi.draft(await accessToken(), orgId, repoId, entry.path),
  });
  const docs = useMutation({
    mutationFn: async () => docDraftApi.draft(await accessToken(), orgId, repoId, entry.path),
  });
  const busy = draft.isPending || docs.isPending;
  const file = useQuery({
    queryKey: ["org", orgId, "repo", repoId, "file", entry.path],
    queryFn: async () => repoApi.file(await accessToken(), orgId, repoId, entry.path),
    staleTime: STALE,
  });
  if (file.isPending) return <LoadingState>Reading {entry.path} from GitHub…</LoadingState>;
  if (file.isError)
    return <ErrorState onRetry={() => file.refetch()}>{errorText(file.error, "Couldn’t load this file.")}</ErrorState>;
  const f = file.data;
  const lines = f.content === null ? [] : f.content.split("\n");

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2 text-xs text-muted-foreground">
        <span>
          {f.content !== null && `${f.lines} ${f.lines === 1 ? "line" : "lines"} · `}
          {formatSize(f.size)}
          {f.language && ` · ${f.language}`}
        </span>
        <span className="flex flex-wrap gap-2">
          {f.content !== null && canDraftTests(f.path, f.language) && (
            <Button
              size="sm"
              onClick={() => {
                docs.reset();
                draft.mutate();
              }}
              disabled={busy}
            >
              {draft.isPending ? "Drafting…" : "Draft tests"}
            </Button>
          )}
          {f.content !== null && canDraftDocs(f.language) && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                draft.reset();
                docs.mutate();
              }}
              disabled={busy}
            >
              {docs.isPending ? "Drafting…" : "Draft docs"}
            </Button>
          )}
          <a href={f.html_url} target="_blank" rel="noopener noreferrer" className="rounded-md border border-border px-3 py-1 hover:bg-muted">
            Open on GitHub
          </a>
        </span>
      </div>
      {!draft.isIdle && (
        <div className="border-b border-border p-3">
          {draft.isPending && <LoadingState>Reading the file and drafting tests…</LoadingState>}
          {draft.isError && (
            <ErrorState onRetry={() => draft.mutate()}>
              {draft.error instanceof ApiError ? draft.error.message : "Couldn’t draft tests for this file."}
            </ErrorState>
          )}
          {draft.isSuccess && <TestDraftView draft={draft.data} repo={repo} onClose={() => draft.reset()} />}
        </div>
      )}
      {!docs.isIdle && (
        <div className="border-b border-border p-3">
          {docs.isPending && <LoadingState>Reading the file and drafting documentation…</LoadingState>}
          {docs.isError && (
            <ErrorState onRetry={() => docs.mutate()}>
              {docs.error instanceof ApiError ? docs.error.message : "Couldn’t draft documentation for this file."}
            </ErrorState>
          )}
          {docs.isSuccess && <DocDraftView draft={docs.data} repo={repo} onClose={() => docs.reset()} />}
        </div>
      )}
      {(f.withheld_lines > 0 || f.truncated) && (
        <ul className="space-y-1 border-b border-border bg-muted px-4 py-2 text-xs text-muted-foreground">
          {f.withheld_lines > 0 && (
            <li>
              {f.withheld_lines} {f.withheld_lines === 1 ? "line looks" : "lines look"} like a credential and{" "}
              {f.withheld_lines === 1 ? "is" : "are"} hidden.
            </li>
          )}
          {f.truncated && <li>Only the first {f.lines.toLocaleString()} lines are shown. Open it on GitHub for the rest.</li>}
        </ul>
      )}
      {f.not_shown ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">{NOT_SHOWN[f.not_shown]}</p>
      ) : lines.length === 0 || (lines.length === 1 && lines[0] === "") ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">This file is empty.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse font-mono text-xs">
            <tbody>
              {lines.map((text, i) => (
                <tr key={i} id={`L${i + 1}`}>
                  <td className="w-12 select-none px-3 text-right align-top text-muted-foreground">{i + 1}</td>
                  <td className={text === WITHHELD ? "px-2 italic text-muted-foreground" : "whitespace-pre px-2"}>{text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
