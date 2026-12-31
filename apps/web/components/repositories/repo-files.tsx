"use client";

import { useQuery } from "@tanstack/react-query";
import { CornerLeftUp, File, Folder, GitBranch, Lock, Package } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { FilePath } from "@/components/file-path";
import { FileView, STALE } from "@/components/repositories/file-view";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Row, RowLink } from "@/components/ui/row";
import { SkeletonRows } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { ApiError, repoApi, type Repo, type TreeEntry } from "@/lib/api";
import { childrenOf, crumbs, fileCounts, findFiles, formatSize, nameOf, parentOf } from "@/lib/file-tree";
import { accessToken } from "@/lib/supabase/token";

type HrefFor = (path: string) => string;

/**
 * Browse the repository's default branch, read live from GitHub (never stored). Folders and
 * files come from one tree request; a file's text is fetched when it is opened. Everything is
 * rendered as text; credential-looking lines arrive already withheld.
 */
export function RepoFiles({ orgId, repo, canBrowse }: { orgId: string; repo: Repo; canBrowse: boolean }) {
  const path = (useSearchParams().get("path") ?? "").replace(/^\/+|\/+$/g, "");
  const base = `/repositories/${repo.id}?tab=files`;
  const hrefFor: HrefFor = (p) => (p ? `${base}&path=${encodeURIComponent(p)}` : base);

  const tree = useQuery({
    queryKey: ["org", orgId, "repo", repo.id, "tree"],
    queryFn: async () => repoApi.tree(await accessToken(), orgId, repo.id),
    enabled: canBrowse,
    staleTime: STALE,
  });

  if (!canBrowse)
    return <EmptyState title="Members can browse files">Ask an admin for member access to read this repository’s files here.</EmptyState>;
  if (tree.isPending)
    return (
      <Card>
        <SkeletonRows label="Reading the file list from GitHub…" rows={8} />
      </Card>
    );
  if (tree.isError)
    return (
      <ErrorState onRetry={() => tree.refetch()}>
        {tree.error instanceof ApiError ? tree.error.message : "Couldn’t load the files."}
      </ErrorState>
    );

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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Breadcrumb path={path} hrefFor={hrefFor} root={repo.full_name.split("/")[1] ?? repo.full_name} />
        <span className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
          <GitBranch className="h-3.5 w-3.5" aria-hidden /> {tree.data.ref}
        </span>
      </div>
      {tree.data.truncated && (
        <p className="rounded-md bg-warning/10 px-3 py-2 text-xs leading-relaxed">
          This repository has more files than GitHub lists at once, so some are missing here. Open it on GitHub to see them all.
        </p>
      )}
      {here?.type === "file" ? (
        <FileView key={path} orgId={orgId} repo={repo} entry={here} />
      ) : (
        <Folders key={path} entries={entries} path={path} hrefFor={hrefFor} />
      )}
    </div>
  );
}

function Breadcrumb({ path, hrefFor, root }: { path: string; hrefFor: HrefFor; root: string }) {
  const parts = crumbs(path);
  const link = "rounded-sm text-muted-foreground transition-colors hover:text-primary hover:underline";
  return (
    <nav aria-label="File path" className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 font-mono text-sm">
      {parts.length === 0 ? (
        <span className="font-medium">{root}</span>
      ) : (
        <Link href={hrefFor("")} scroll={false} className={link}>
          {root}
        </Link>
      )}
      {parts.map((c, i) => (
        <span key={c.path} className="flex min-w-0 items-center gap-1.5">
          <span className="text-muted-foreground">/</span>
          {i === parts.length - 1 ? (
            <span className="font-medium wrap-anywhere" aria-current="page">
              {c.name}
            </span>
          ) : (
            <Link href={hrefFor(c.path)} scroll={false} className={link}>
              {c.name}
            </Link>
          )}
        </span>
      ))}
    </nav>
  );
}

/** One folder, with a box that finds a file anywhere in the repository; what it finds takes the folder's place. */
function Folders({ entries, path, hrefFor }: { entries: TreeEntry[]; path: string; hrefFor: HrefFor }) {
  const [filter, setFilter] = useState("");
  const counts = useMemo(() => fileCounts(entries), [entries]);
  return (
    <div className="space-y-3">
      <label className="block">
        <span className="sr-only">Go to file</span>
        <Input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Go to file: type part of a path, like auth.py"
          className="font-mono text-[0.8125rem]"
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      <Card>
        {filter.trim() ? (
          <Found files={findFiles(entries, filter)} hrefFor={hrefFor} />
        ) : (
          <ul className="divide-y divide-border text-sm">
            {path && (
              <Row className="gap-x-3 py-2.5">
                <CornerLeftUp aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
                <RowLink href={hrefFor(parentOf(path))} className="font-mono text-muted-foreground">
                  ..
                </RowLink>
              </Row>
            )}
            <Listing entries={childrenOf(entries, path)} counts={counts} hrefFor={hrefFor} />
          </ul>
        )}
      </Card>
    </div>
  );
}

function Found({ files, hrefFor }: { files: TreeEntry[]; hrefFor: HrefFor }) {
  if (files.length === 0) return <p className="px-4 py-4 text-sm text-muted-foreground">No file path contains that.</p>;
  return (
    <ul className="divide-y divide-border text-sm">
      {files.map((e) => (
        <Row key={e.path} className="flex-nowrap gap-x-3 py-2.5">
          <Icon entry={e} />
          <RowLink href={hrefFor(e.path)} className="font-normal">
            <FilePath path={e.path} />
          </RowLink>
        </Row>
      ))}
    </ul>
  );
}

function Icon({ entry }: { entry: TreeEntry }) {
  const Shape = entry.type === "dir" ? Folder : entry.type === "submodule" ? Package : entry.secret ? Lock : File;
  return <Shape aria-hidden className={entry.type === "dir" ? "h-4 w-4 shrink-0 fill-foreground/12 text-foreground/70" : "h-4 w-4 shrink-0 text-muted-foreground"} />;
}

function Listing({ entries, counts, hrefFor }: { entries: TreeEntry[]; counts: Map<string, number>; hrefFor: HrefFor }) {
  if (entries.length === 0) return <li className="px-4 py-4 text-muted-foreground">This folder is empty.</li>;
  return entries.map((e) => {
    const files = counts.get(e.path) ?? 0;
    return (
      <Row key={e.path} className="flex-nowrap gap-x-3 py-2.5">
        <Icon entry={e} />
        {e.type === "submodule" ? (
          <span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem]">{nameOf(e.path)}</span>
        ) : (
          <span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem]">
            <RowLink href={hrefFor(e.path)} className={e.type === "dir" ? undefined : "font-normal"}>
              {nameOf(e.path)}
            </RowLink>
          </span>
        )}
        <span className="figure shrink-0 text-xs text-muted-foreground">
          {e.type === "submodule" && "submodule"}
          {e.type === "dir" && `${files.toLocaleString()} ${files === 1 ? "file" : "files"}`}
          {e.type === "file" && (e.secret ? <span>not shown</span> : formatSize(e.size))}
        </span>
      </Row>
    );
  });
}
