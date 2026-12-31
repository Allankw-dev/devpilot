import { cn } from "@/lib/utils";

/** On or off, at once. `label` is what it turns on; say the state in words beside it too. */
export function Switch({ label, on, onChange, disabled }: { label: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full border transition-colors duration-(--time-quick) after:absolute after:-inset-2.5 disabled:cursor-progress",
        on ? "border-primary bg-primary" : "border-border-strong bg-elevated",
      )}
    >
      <span aria-hidden className={cn("switch-thumb absolute left-[3px] top-[3px] h-4 w-4 rounded-full", on ? "translate-x-5 bg-primary-foreground" : "bg-border-strong")} />
    </button>
  );
}
