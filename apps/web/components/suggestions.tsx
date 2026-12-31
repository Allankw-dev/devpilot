import { Card } from "@/components/ui/card";

/** Questions to ask or searches to run with one press. */
export function Suggestions({ title, items, icon, onPick }: { title: string; items: string[]; icon: React.ReactNode; onPick: (item: string) => void }) {
  return (
    <section aria-label={title} className="mt-7">
      <h2 className="mb-2 text-sm font-medium text-muted-foreground">{title}</h2>
      <Card>
        <ul className="divide-y divide-border">
          {items.map((item) => (
            <li key={item}>
              <button
                type="button"
                onClick={() => onPick(item)}
                className="group flex w-full items-center gap-4 px-4 py-3 text-left text-[0.9375rem] leading-6 transition-colors hover:bg-foreground/[0.035] focus-visible:-outline-offset-2"
              >
                <span className="min-w-0 flex-1 wrap-anywhere">{item}</span>
                <span
                  aria-hidden
                  className="shrink-0 text-muted-foreground transition-[translate,color] duration-(--time-quick) group-hover:-translate-y-0.5 group-hover:text-primary [&>svg]:h-4 [&>svg]:w-4"
                >
                  {icon}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}
