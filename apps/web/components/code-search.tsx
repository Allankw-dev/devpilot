"use client";

import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";

import { Results } from "@/components/search/results";
import { Suggestions } from "@/components/suggestions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Slab } from "@/components/ui/slab";
import { ErrorState } from "@/components/ui/states";
import { ApiError, codeApi, type Repo, type SearchHit } from "@/lib/api";
import { distances, wordsOf } from "@/lib/code-search";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

export const MAX_QUERY = 500;
export const EXAMPLES = [
  "Where a request is checked for permission",
  "Trying again after a timeout",
  "Reading settings from the environment",
  "Writing several rows in one transaction",
];
const KEPT_FOR = 30 * 60_000;

interface Asked {
  query: string;
  repoId: string;
}
interface LastSearch extends Asked {
  hits: SearchHit[];
  selected: number;
}

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Search by meaning. The last search stays for half an hour, so coming back from a file costs no second AI call. */
export function CodeSearch({ orgId, repos }: { orgId: string; repos: Repo[] }) {
  const queryClient = useQueryClient();
  const key = ["org", orgId, "last-search"];
  const last = useQuery<LastSearch>({ queryKey: key, queryFn: skipToken, gcTime: KEPT_FOR, staleTime: Infinity }).data;
  const [query, setQuery] = useState(last?.query ?? "");
  const [chosenRepo, setChosenRepo] = useState(last?.repoId ?? "");
  const [near, setNear] = useState<number | null>(null);

  const indexed = repos.filter((r) => r.index.searchable);
  const byId = useMemo(() => new Map(repos.map((r) => [r.id, r])), [repos]);
  const words = useMemo(() => wordsOf(last?.query ?? ""), [last?.query]);
  const repoId = indexed.some((r) => r.id === chosenRepo) ? chosenRepo : ""; // it may be gone since the last search

  const search = useMutation({
    mutationFn: async (asked: Asked) =>
      codeApi.search(await accessToken(), orgId, { query: asked.query, ...(asked.repoId ? { repository_id: asked.repoId } : {}) }),
    onSuccess: ({ results }, asked) => {
      setNear(null);
      queryClient.setQueryData<LastSearch>(key, { ...asked, hits: results, selected: 0 });
    },
  });
  const run = (text: string) => {
    const wanted = text.trim();
    if (wanted && !search.isPending) search.mutate({ query: wanted, repoId });
  };
  const select = (selected: number) => queryClient.setQueryData<LastSearch>(key, (old) => old && { ...old, selected });

  const hits = last?.hits ?? [];
  const files = new Set(hits.map((h) => `${h.repository_id} ${h.path}`)).size;

  return (
    <>
      <Slab role="search" aria-label="Code search" className="focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(query);
          }}
        >
          <div className="flex items-center gap-3 px-5 pt-5 sm:px-6 sm:pt-6">
            <Search aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />
            <input
              type="search"
              enterKeyHint="search"
              value={query}
              maxLength={MAX_QUERY}
              aria-label="What are you looking for?"
              placeholder="Describe the code you’re looking for…"
              onChange={(e) => setQuery(e.target.value)}
              className="h-9 min-w-0 flex-1 bg-transparent text-lg placeholder:text-muted-foreground focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
          </div>
          <div className="flex items-end gap-3 p-4 pt-5 sm:px-6 sm:pb-5">
            <Select value={repoId} onChange={(e) => setChosenRepo(e.target.value)} aria-label="Repository" wrapperClassName="block w-full max-w-72">
              <option value="">All indexed repositories</option>
              {indexed.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.full_name}
                </option>
              ))}
            </Select>
            <Button type="submit" variant="primary" className="ml-auto" disabled={search.isPending || !query.trim()}>
              {search.isPending ? "Searching…" : "Search"}
            </Button>
          </div>
        </form>
        {hits.length > 1 && <Closeness key={last?.query} hits={hits} selected={last?.selected ?? 0} near={near} onSelect={select} />}
      </Slab>

      {search.isError && (
        <ErrorState className="mt-6" onRetry={() => search.variables && search.mutate(search.variables)}>
          {search.error instanceof ApiError ? search.error.message : "The search failed."}
        </ErrorState>
      )}

      {last ? (
        <div className={cn("mt-7 transition-opacity", search.isPending && "opacity-60 delay-200")}>
          <p role="status" className="mb-3 text-sm text-muted-foreground">
            {search.isPending ? (
              "Searching…"
            ) : hits.length === 0 ? (
              "Nothing found."
            ) : (
              <>
                <span className="font-medium text-foreground">
                  {count(hits.length, "place")} in {count(files, "file")}
                </span>
                , closest in meaning first. Search always shows the closest code, even when nothing fits.
              </>
            )}
          </p>
          {hits.length > 0 && <Results key={last.query} hits={hits} repos={byId} words={words} selected={last.selected} onSelect={select} onNear={setNear} />}
        </div>
      ) : search.isPending ? (
        <ResultsLoading />
      ) : (
        <Suggestions
          title="For example"
          items={EXAMPLES}
          icon={<Search />}
          onPick={(example) => {
            setQuery(example);
            run(example);
          }}
        />
      )}
    </>
  );
}

/** A tick for every result, placed by how close it is. A gap shows where the good answers end better than a number could. */
function Closeness({ hits, selected, near, onSelect }: { hits: SearchHit[]; selected: number; near: number | null; onSelect: (index: number) => void }) {
  const at = distances(hits.map((h) => h.score));
  return (
    <div aria-hidden className="border-t border-border px-5 pb-3.5 pt-3 sm:px-6">
      <div data-closeness className="relative h-6">
        <span className="absolute inset-x-0 bottom-0 h-px bg-border-strong/60" />
        {at.map((distance, i) => (
          <span
            key={i}
            data-tick={i}
            onClick={() => onSelect(i)}
            className="grow-up absolute bottom-0 flex h-6 w-[3px] cursor-pointer after:absolute after:-inset-x-1 after:inset-y-0"
            style={{ left: `calc((100% - 3px) * ${distance.toFixed(4)})`, "--i": i, "--step": "35ms" } as React.CSSProperties}
          >
            <span
              className={cn(
                "h-6 w-full origin-bottom rounded-full transition-[scale,background-color] duration-(--time-quick)",
                i === selected ? "bg-primary" : i === near ? "bg-foreground" : "scale-y-50 bg-foreground/45",
              )}
            />
          </span>
        ))}
      </div>
      <p className="mt-1.5 flex justify-between gap-4 text-xs text-muted-foreground">
        <span>Closest in meaning</span>
        <span>Further away</span>
      </p>
    </div>
  );
}

function ResultsLoading() {
  return (
    <div role="status" className="arrive mt-7">
      <span className="sr-only">Searching your code…</span>
      <Skeleton className="mb-4 h-4 w-64" />
      <div className="grid gap-x-6 gap-y-5 xl:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="space-y-5 px-3 pt-2">
          {["w-4/5", "w-3/5", "w-11/12", "w-2/3"].map((width) => (
            <div key={width} className="space-y-2">
              <Skeleton className={cn("h-3.5", width)} />
              <Skeleton className="h-3 w-1/3" />
            </div>
          ))}
        </div>
        <Card className="space-y-3 p-5 max-xl:hidden">
          {["w-1/3", "w-2/3", "w-1/2", "w-3/5", "w-2/5", "w-1/2", "w-1/4"].map((width, i) => (
            <Skeleton key={i} className={cn("h-3", width)} />
          ))}
        </Card>
      </div>
    </div>
  );
}
