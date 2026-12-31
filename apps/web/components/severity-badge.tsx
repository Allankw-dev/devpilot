import { CircleAlert, Info, OctagonAlert, TriangleAlert } from "lucide-react";

import type { Severity } from "@/lib/api";
import { cn } from "@/lib/utils";

const SEVERITY: Record<Severity, { icon: typeof Info; word: string; style: string }> = {
  critical: { icon: OctagonAlert, word: "Critical", style: "border-danger/50 bg-danger/12 text-danger" },
  high: { icon: TriangleAlert, word: "High", style: "border-transparent bg-warning/12 text-warning" },
  medium: { icon: CircleAlert, word: "Medium", style: "border-border-strong/60 bg-elevated text-foreground" },
  low: { icon: CircleAlert, word: "Low", style: "border-border text-muted-foreground" },
  info: { icon: Info, word: "Info", style: "border-border text-muted-foreground" },
};

/** How serious a finding is: a sign, a word and a color, so it never hangs on color alone. */
export function SeverityBadge({ severity, className }: { severity: Severity; className?: string }) {
  const { icon: Icon, word, style } = SEVERITY[severity];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-sm border px-1.5 py-0.5 text-xs font-medium leading-4", style, className)}>
      <Icon aria-hidden className="h-3 w-3" />
      {word}
    </span>
  );
}

/** The sign alone, for a tight list where the word is read out. */
export function SeverityMark({ severity }: { severity: Severity }) {
  const { icon: Icon, word } = SEVERITY[severity];
  const color = { critical: "text-danger", high: "text-warning", medium: "text-foreground", low: "text-muted-foreground", info: "text-muted-foreground" }[severity];
  return (
    <>
      <Icon aria-hidden className={cn("h-3.5 w-3.5 shrink-0", color)} />
      <span className="sr-only">{word}: </span>
    </>
  );
}
