import { cn } from "@/lib/utils";

/** A row of mutually exclusive choices drawn as one control (a time range, a view). */
export function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md border border-border bg-card p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={cn(
            "rounded-sm px-2.5 py-1 text-xs transition-colors",
            value === o.value ? "bg-foreground font-medium text-background" : "text-muted-foreground hover:bg-elevated hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
