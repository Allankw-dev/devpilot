"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronDown, Plus } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { conversationApi } from "@/lib/api";
import { byAge } from "@/lib/conversations";
import { ago } from "@/lib/format";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

const PAGE = 50;

/** Your conversations, latest first. Beside the page on a wide window; folded into one button above it on a smaller one. */
export function ConversationList({ orgId, activeId }: { orgId: string; activeId: string | null }) {
  const [openAt, setOpenAt] = useState<string | null>(null);
  const here = activeId ?? "new";
  const open = openAt === here; // choosing a conversation folds the list again
  const conversations = useInfiniteQuery({
    queryKey: ["org", orgId, "conversations"],
    queryFn: async ({ pageParam }) => conversationApi.list(await accessToken(), orgId, { limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.length === PAGE ? all.length * PAGE : undefined),
  });
  const groups = useMemo(() => byAge(conversations.data?.pages.flat() ?? []), [conversations.data]);

  return (
    <aside aria-label="Conversations" className="min-w-0 xl:sticky xl:top-22">
      <div className="flex gap-2">
        <Link href="/assistant" className={cn(buttonVariants({ size: "sm" }), "xl:w-full")}>
          <Plus aria-hidden className="h-4 w-4" /> New conversation
        </Link>
        <Button size="sm" variant="ghost" className="xl:hidden" aria-expanded={open} aria-controls="conversation-list" onClick={() => setOpenAt(open ? null : here)}>
          Earlier ones <ChevronDown aria-hidden className={cn("h-4 w-4 transition-[rotate] duration-(--time-quick)", open && "rotate-180")} />
        </Button>
      </div>
      <div
        id="conversation-list"
        className={cn("-mx-2 mt-4 max-h-[60dvh] overflow-y-auto overscroll-contain px-0.5 pb-1 xl:max-h-[calc(100dvh-10rem)]", open ? "max-xl:arrive" : "max-xl:hidden")}
      >
        {conversations.isPending && (
          <div role="status" className="space-y-5 px-2 pt-1">
            <span className="sr-only">Loading your conversations…</span>
            {["w-11/12", "w-3/4", "w-5/6"].map((width) => (
              <div key={width} className="space-y-2">
                <Skeleton className={cn("h-3.5", width)} />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ))}
          </div>
        )}
        {conversations.isError && (
          <ErrorState className="px-2" onRetry={() => void conversations.refetch()}>
            Couldn’t load conversations.
          </ErrorState>
        )}
        {conversations.isSuccess && groups.length === 0 && <p className="px-2 text-sm text-muted-foreground">No conversations yet.</p>}
        {groups.map((group) => (
          <section key={group.label} aria-label={group.label} className="mb-4">
            <h2 className="px-2 pb-1 text-xs font-medium text-muted-foreground">{group.label}</h2>
            <ul>
              {group.conversations.map((c) => (
                <li key={c.id}>
                  <Link
                    href={`/assistant?c=${c.id}`}
                    aria-current={c.id === activeId ? "page" : undefined}
                    className={cn(
                      "block rounded-md px-2 py-2 text-sm leading-5 transition-colors hover:bg-foreground/[0.05] focus-visible:-outline-offset-2",
                      c.id === activeId && "bg-foreground/[0.07] font-medium",
                    )}
                  >
                    <span className="line-clamp-2 wrap-anywhere">{c.title}</span>
                    <span className="mt-0.5 block truncate text-xs font-normal text-muted-foreground">
                      {c.repository ?? "All repositories"} · {ago(c.updated_at)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {conversations.hasNextPage && (
          <Button size="sm" variant="ghost" className="ml-1" disabled={conversations.isFetchingNextPage} onClick={() => void conversations.fetchNextPage()}>
            {conversations.isFetchingNextPage ? "Loading…" : "Show older ones"}
          </Button>
        )}
      </div>
    </aside>
  );
}
