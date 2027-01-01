"use client";

import { Check } from "lucide-react";
import { useRef } from "react";

import { Card, CardHeader } from "@/components/ui/card";
import { turnTheme, type Theme } from "@/lib/theme";
import { useTheme } from "@/lib/use-theme";
import { cn } from "@/lib/utils";

const THEMES: readonly Theme[] = ["light", "dark"];
const LABEL: Record<Theme, string> = { light: "Light", dark: "Dark" };

const Line = ({ className }: { className: string }) => <span className={cn("block h-[3px] rounded-full bg-foreground/25", className)} />;

/** The app as it looks in one theme, small. It is drawn with that theme's own colors, whatever the page around it wears. */
function AppWindow({ theme, chosen }: { theme: Theme; chosen: boolean }) {
  return (
    <span aria-hidden className={cn("block overflow-hidden rounded-lg border text-left border-border-strong bg-background text-foreground shadow-menu", theme === "dark" ? "dark" : "paper")}>
      <span className="flex h-8 items-center justify-end gap-1.5 border-b border-border px-3 text-xs font-medium">
        {chosen && <Check className="arrive h-3.5 w-3.5 text-primary" />}
        {LABEL[theme]}
      </span>
      <span className="grid aspect-[16/9] grid-cols-[24%_minmax(0,1fr)]">
        <span className="sidebar-ink grid content-start gap-2 bg-sidebar p-[9%] pt-[14%]">
          <span className="mb-1 block h-3 w-3 rounded-[3px] bg-primary" />
          <Line className="w-4/5" />
          <Line className="w-3/5" />
          <Line className="w-4/5 bg-primary" />
          <Line className="w-1/2" />
          <Line className="w-2/3" />
        </span>
        <span className="grid content-start gap-[7%] p-[6%]">
          <span className="font-display text-base leading-none sm:text-lg">Dashboard</span>
          <span className="sidebar-ink flex aspect-[16/5.4] items-end gap-[3%] rounded-md bg-sidebar px-[5%] pb-[4%] pt-3">
            {[45, 70, 38, 88, 60, 74, 52].map((height, i) => (
              <span key={i} className={cn("flex-1 rounded-t-[2px]", i === 3 ? "bg-primary" : "bg-foreground/25")} style={{ height: `${height}%` }} />
            ))}
          </span>
          <span className="grid gap-2.5 rounded-md border border-border bg-card p-[5%]">
            <span className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
              <Line className="w-1/2" />
            </span>
            <span className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-warning" />
              <Line className="w-2/3" />
            </span>
          </span>
        </span>
      </span>
    </span>
  );
}

/** Light or dark, as two sheets on a pile: the chosen one lies on top, and the page around it changes with it. */
export function Appearance() {
  const theme = useTheme();
  const pile = useRef<HTMLDivElement>(null);
  const other: Theme = theme === "light" ? "dark" : "light";

  return (
    <Card className="min-w-0">
      <CardHeader title="Appearance" className="px-5" description="Remembered in this browser." />
      <div className="px-5 pb-6 pt-1">
        <div
          ref={pile}
          role="radiogroup"
          aria-label="Theme"
          className="relative mx-auto aspect-[16/9.8] w-full max-w-lg"
          onKeyDown={(e) => {
            if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
            e.preventDefault();
            const next = pile.current?.querySelector<HTMLElement>(`[data-theme="${other}"]`);
            next?.focus();
            turnTheme(other, next);
          }}
        >
          {THEMES.map((t) => {
            const chosen = theme === t;
            return (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={chosen}
                aria-label={LABEL[t]}
                data-theme={t}
                tabIndex={chosen ? 0 : -1}
                onClick={(e) => turnTheme(t, e.currentTarget)}
                className={cn("sheet absolute left-0 top-0 w-4/5 rounded-lg", chosen ? "sheet-top" : "sheet-under")}
              >
                <AppWindow theme={t} chosen={chosen} />
              </button>
            );
          })}
        </div>
      </div>
    </Card>
  );
}
