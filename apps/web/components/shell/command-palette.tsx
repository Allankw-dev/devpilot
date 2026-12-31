"use client";

import { useQuery } from "@tanstack/react-query";
import { CornerDownLeft, GitBranch, GitPullRequest, type LucideIcon, Moon, Search, SearchX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { orgApi, reviewApi } from "@/lib/api";
import { matches } from "@/lib/fuzzy";
import { NAV_ITEMS } from "@/lib/nav";
import { accessToken } from "@/lib/supabase/token";
import { applyTheme, currentTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

interface Entry {
  id: string;
  group: "Pages" | "Repositories" | "Open pull requests" | "Actions";
  label: string;
  detail?: string;
  icon: LucideIcon;
  run: () => void;
}

const PER_GROUP = 6;

/** Ctrl+K: go to any page, repository or open pull request by typing part of its name. */
export function CommandPalette({ orgId, open, onClose }: { orgId: string | undefined; open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  return (
    // The dialog itself keeps the keyboard inside and closes on Escape. A press outside the panel lands on it, not on the panel.
    <dialog
      ref={dialog}
      aria-label="Search and go to"
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && onClose()}
      className="palette m-0 mx-auto mt-[12vh] w-[min(40rem,calc(100vw-1.5rem))] rounded-xl border border-border-strong bg-card p-0 text-foreground shadow-menu"
    >
      {open && <Palette orgId={orgId} onClose={onClose} />}
    </dialog>
  );
}

function Palette({ orgId, onClose }: { orgId: string | undefined; onClose: () => void }) {
  const router = useRouter();
  const listId = useId();
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  // The same queries as the pages', so what is already loaded shows at once.
  const repos = useQuery({
    queryKey: ["org", orgId, "repos"],
    queryFn: async () => orgApi.repos(await accessToken(), orgId!),
    enabled: !!orgId,
  });
  const pulls = useQuery({
    queryKey: ["org", orgId, "pull-requests", "needs-you"],
    queryFn: async () => reviewApi.list(await accessToken(), orgId!, "open", { limit: 100 }),
    enabled: !!orgId,
  });

  const loading = repos.isLoading || pulls.isLoading;
  const failed = repos.isError || pulls.isError;

  const entries = useMemo(() => {
    const go = (href: string) => () => router.push(href);
    const all: Entry[] = [
      ...NAV_ITEMS.map((item): Entry => ({ id: item.id, group: "Pages", label: item.label, icon: item.icon, run: go(item.href) })),
      ...(pulls.data ?? []).map((pull): Entry => ({
        id: pull.id, group: "Open pull requests", label: pull.title, detail: `${pull.repository} #${pull.number}`, icon: GitPullRequest,
        run: go(`/code-reviews/${pull.id}`),
      })),
      ...(repos.data ?? []).map((repo): Entry => ({
        id: repo.id, group: "Repositories", label: repo.full_name, detail: repo.description ?? undefined, icon: GitBranch,
        run: go(`/repositories/${repo.id}`),
      })),
      { id: "theme", group: "Actions", label: "Switch between light and dark", icon: Moon, run: () => applyTheme(currentTheme() === "dark" ? "light" : "dark") },
    ];
    // Before anything is typed: the pages and the newest pull requests, not everything there is.
    const found = text.trim() ? all.filter((entry) => matches(text, `${entry.label} ${entry.detail ?? ""}`)) : all;
    const shown = new Map<string, number>();
    return found.filter((entry) => {
      const count = shown.get(entry.group) ?? 0;
      shown.set(entry.group, count + 1);
      return entry.group === "Pages" || count < PER_GROUP;
    });
  }, [pulls.data, repos.data, router, text]);

  const chosen = Math.min(at, entries.length - 1);
  const move = (to: number) => {
    setAt((to + entries.length) % entries.length);
  };
  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView?.({ block: "nearest" });
  }, [chosen, entries]);

  const run = (entry: Entry | undefined) => {
    if (!entry) return;
    onClose();
    entry.run();
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const steps: Record<string, () => void> = {
      ArrowDown: () => move(chosen + 1),
      ArrowUp: () => move(chosen - 1),
      Enter: () => run(entries[chosen]),
    };
    const step = steps[event.key];
    if (!step || entries.length === 0) return;
    event.preventDefault();
    step();
  };

  return (
    <div>
      <div className="flex items-center gap-3 border-b border-border px-4">
        <Search aria-hidden className="h-[1.125rem] w-[1.125rem] shrink-0 text-muted-foreground" />
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={entries[chosen] ? `${listId}-${chosen}` : undefined}
          aria-label="Search pages, repositories and pull requests"
          placeholder="Search pages, repositories and pull requests"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setAt(0);
          }}
          onKeyDown={onKeyDown}
          className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground focus-visible:outline-none"
        />
        <kbd className="key-cap">Esc</kbd>
      </div>
      <div ref={list} id={listId} role="listbox" aria-label="Results" className="max-h-[min(26rem,56vh)] overflow-y-auto p-2">
        {entries.map((entry, i) => {
          const Icon = entry.icon;
          const first = i === 0 || entries[i - 1].group !== entry.group;
          return (
            <div key={`${entry.group}-${entry.id}`}>
              {first && (
                <p role="presentation" className="px-2.5 pb-1 pt-2.5 text-xs font-medium text-muted-foreground">
                  {entry.group}
                </p>
              )}
              <div
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === chosen}
                onPointerMove={() => setAt(i)}
                onClick={() => run(entry)}
                className={cn("flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 text-sm", i === chosen && "bg-primary text-primary-foreground")}
              >
                <Icon aria-hidden className={cn("h-4 w-4 shrink-0", i !== chosen && "text-muted-foreground")} />
                <span className="min-w-0 flex-1 truncate">{entry.label}</span>{" "}
                {entry.detail && (
                  <span className={cn("hidden max-w-[45%] truncate text-xs sm:block", i !== chosen && "text-muted-foreground")}>{entry.detail}</span>
                )}
                {i === chosen && <CornerDownLeft aria-hidden className="h-3.5 w-3.5 shrink-0" />}
              </div>
            </div>
          );
        })}
        {entries.length === 0 && (
          <p className="flex flex-col items-center gap-2 px-4 py-10 text-sm text-muted-foreground">
            <SearchX aria-hidden className="h-5 w-5" />
            {loading ? "Still loading your repositories…" : `Nothing here is called “${text}”.`}
          </p>
        )}
        {failed && <p className="px-2.5 py-2 text-xs text-danger">Some repositories or pull requests couldn’t be loaded, so they aren’t listed.</p>}
      </div>
    </div>
  );
}
