export type Day<T> = { key: string; label: string; items: T[] };

/** Things under the day they happened on, in the reader's own time zone: Today, Yesterday, then dates. They must be in order of time. */
export function inDays<T>(things: readonly T[], when: (thing: T) => string, now = new Date()): Day<T>[] {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const days: Day<T>[] = [];
  for (const thing of things) {
    const at = new Date(when(thing));
    const key = at.toDateString();
    if (days.at(-1)?.key !== key) {
      const label =
        key === now.toDateString()
          ? "Today"
          : key === yesterday.toDateString()
            ? "Yesterday"
            : at.toLocaleDateString(undefined, {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: at.getFullYear() === now.getFullYear() ? undefined : "numeric",
              });
      days.push({ key, label, items: [] });
    }
    days[days.length - 1].items.push(thing);
  }
  return days;
}
