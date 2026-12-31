import { cn } from "@/lib/utils";

/** A row of mutually exclusive choices drawn as one control (a time range, a view). The thumb slides to the chosen one. */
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
  const chosen = options.findIndex((o) => o.value === value);
  return (
    <div role="group" aria-label={label} className="relative inline-grid h-9 auto-cols-fr grid-flow-col rounded-md bg-foreground/8 p-1">
      {chosen >= 0 && (
        <span
          aria-hidden
          className="segment-thumb absolute inset-y-1 left-1 rounded-[0.3125rem] bg-card shadow-panel"
          style={{ width: `calc((100% - 0.5rem) / ${options.length})`, transform: `translateX(${chosen * 100}%)` }}
        />
      )}
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={cn(
            "relative rounded-[0.3125rem] px-3 text-xs font-medium transition-colors",
            value === o.value ? "text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
