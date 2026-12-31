const MOST = 36;

/**
 * One tick for every file that depends on this one; the tall ones are tests. Decorative: the words beside it say the same. Past the most
 * it can show, the last ticks fade out instead of pretending that this is all.
 */
export function Reach({ total, tests }: { total: number; tests: number }) {
  if (total === 0) return null;
  const shown = Math.min(total, MOST);
  const cut = total > MOST;
  // Cut in the same proportion, but never so that a file with tests seems to have none.
  const tall = cut ? Math.min(shown, Math.max(tests > 0 ? 1 : 0, Math.round((tests / total) * shown))) : tests;
  return (
    <span aria-hidden data-reach={total} className="flex h-4 items-end gap-[3px]">
      {Array.from({ length: shown }, (_, i) => (
        <span
          key={i}
          className={i < tall ? "grow-up h-4 w-[3px] rounded-full bg-foreground" : "grow-up h-2 w-[3px] rounded-full bg-foreground/40"}
          style={{ "--i": i, "--step": "14ms", opacity: cut && i > shown - 6 ? (shown - i) / 6 : undefined } as React.CSSProperties}
        />
      ))}
    </span>
  );
}
