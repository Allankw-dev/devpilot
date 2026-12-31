"use client";

import Link from "next/link";
import { useEffect, useRef, ViewTransition } from "react";

import { cn } from "@/lib/utils";

export interface SectionTab {
  id: string;
  label: string;
  count?: number;
}

/** Tabs that are real links (`?tab=id`), so each one can be bookmarked and shared. The line slides to the chosen one. */
export function SectionTabs({
  tabs,
  active,
  hrefFor,
  label,
}: {
  tabs: SectionTab[];
  active: string;
  hrefFor: (id: string) => string;
  label: string;
}) {
  const nav = useRef<HTMLElement>(null);
  // On a phone the tabs run off the edge: bring the chosen one into view, without moving the page.
  useEffect(() => {
    const chosen = nav.current?.querySelector<HTMLElement>("[aria-current=page]");
    if (nav.current && chosen) nav.current.scrollLeft = chosen.offsetLeft - (nav.current.clientWidth - chosen.offsetWidth) / 2;
  }, [active]);
  return (
    <nav ref={nav} aria-label={label} className="relative mb-7 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-border [scrollbar-width:none]">
      {tabs.map((t) => {
        const current = t.id === active;
        return (
          <Link
            key={t.id}
            href={hrefFor(t.id)}
            scroll={false}
            aria-current={current ? "page" : undefined}
            className={cn(
              "relative whitespace-nowrap rounded-t-md px-3 pb-3 pt-2 text-sm transition-colors focus-visible:-outline-offset-2",
              current ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            {t.count !== undefined && (
              <span className="figure ml-1.5 rounded-sm bg-foreground/8 px-1.5 py-0.5 text-xs font-normal text-muted-foreground">{t.count}</span>
            )}
            {current && (
              <ViewTransition name="section-marker" share="nav-marker" default="none">
                <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-primary" />
              </ViewTransition>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
