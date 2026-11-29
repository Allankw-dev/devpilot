import { cn } from "@/lib/utils";

// Flat tags: a 12% tint of the status color behind full-color text. Color is only for status.
const TONES = {
  neutral: "border-border bg-elevated text-muted-foreground",
  success: "border-transparent bg-success/12 text-success",
  danger: "border-transparent bg-danger/12 text-danger",
  warning: "border-transparent bg-warning/12 text-warning",
  primary: "border-border-strong text-foreground",
} as const;

export function Badge({
  tone = "neutral",
  className,
  children,
}: {
  tone?: keyof typeof TONES;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span className={cn("inline-flex items-center rounded-sm border px-1.5 py-0.5 text-xs font-medium leading-4", TONES[tone], className)}>
      {children}
    </span>
  );
}
