"use client";

import { Menu, Search } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { AiKeyNotice } from "@/components/shell/ai-key-notice";
import { CommandPalette } from "@/components/shell/command-palette";
import { Sidebar } from "@/components/shell/sidebar";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { config } from "@/lib/config";
import { titleFor } from "@/lib/nav";
import { useUiStore } from "@/lib/ui-store";
import { cn } from "@/lib/utils";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { org } = useWorkspace();
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleCollapsed = useUiStore((s) => s.toggleSidebar);
  // Remember where the drawer was opened: moving to another page closes it by itself.
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const drawer = drawerPath === pathname;
  const setDrawer = (open: boolean) => setDrawerPath(open ? pathname : null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawerPanel = useRef<HTMLElement>(null);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault(); // the browser's own search bar
        setSearching((v) => !v);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawerPath(null);
    document.addEventListener("keydown", onKey);
    // Keyboard users land inside the drawer when it opens and go back to the menu button when it closes.
    const button = menuButton.current;
    drawerPanel.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      button?.focus();
    };
  }, [drawer]);

  const title = titleFor(pathname);
  return (
    // The frame is ink; the work lies on a sheet inside it. The page itself scrolls, so the sheet's rounded top belongs to the header.
    <div className="min-h-screen bg-background lg:bg-sidebar">
      <CommandPalette orgId={org?.id} open={searching} onClose={() => setSearching(false)} />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-sm focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground"
      >
        Skip to content
      </a>

      {/* desktop: a fixed column */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-20 hidden transition-[width] duration-200 lg:block",
          collapsed ? "w-16" : "w-64",
        )}
      >
        <Sidebar collapsed={collapsed} onToggleCollapsed={toggleCollapsed} onSearch={() => setSearching(true)} />
      </aside>

      {/* mobile: a drawer */}
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            className="drawer-backdrop absolute inset-0 bg-black/60"
            onClick={() => setDrawer(false)}
          />
          <aside
            ref={drawerPanel}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="drawer-panel absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-border outline-none"
          >
            <Sidebar collapsed={false} onNavigate={() => setDrawer(false)} onClose={() => setDrawer(false)} />
          </aside>
        </div>
      )}

      <div className={cn("transition-[padding] duration-200 lg:pr-2", collapsed ? "lg:pl-16" : "lg:pl-64")}>
        <header className="sticky top-0 z-10 lg:bg-sidebar lg:pt-2">
          <div className="flex h-14 items-center gap-3 border-b border-border bg-background px-4 lg:rounded-t-xl lg:px-6">
            <button
              ref={menuButton}
              type="button"
              onClick={() => setDrawer(true)}
              aria-label="Open navigation"
              aria-expanded={drawer}
              className="-ml-1.5 rounded-md p-2 hover:bg-muted lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden />
            </button>
            <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center text-sm">
              <span className="hidden shrink-0 text-muted-foreground md:inline">{config.productName}</span>
              {org && (
                <>
                  <span className="mx-2 hidden text-muted-foreground md:inline" aria-hidden>
                    /
                  </span>
                  <span className="hidden max-w-48 truncate text-muted-foreground sm:inline">{org.name}</span>
                </>
              )}
              {title && (
                <>
                  <span className="mx-2 hidden text-muted-foreground sm:inline" aria-hidden>
                    /
                  </span>
                  <span className="truncate font-medium" aria-current="page">
                    {title}
                  </span>
                </>
              )}
            </nav>
            <button
              type="button"
              onClick={() => setSearching(true)}
              aria-label="Search and go to"
              className="press flex h-9 items-center gap-2 rounded-md px-2.5 text-sm text-muted-foreground hover:bg-foreground/6 hover:text-foreground lg:hidden"
            >
              <Search className="h-[1.125rem] w-[1.125rem]" aria-hidden />
            </button>
            <ThemeToggle />
          </div>
        </header>
        <main id="main" className="rise bg-background px-4 py-8 sm:px-8 lg:mb-2 lg:min-h-[calc(100vh-5rem)] lg:rounded-b-xl lg:px-10 lg:py-9 *:mx-auto *:max-w-7xl">
          <AiKeyNotice />
          {children}
        </main>
      </div>
    </div>
  );
}
