/** Small facts with their names, two in a row. A fact without a value is left out. */
export function Facts({ facts }: { facts: [name: string, value: React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border px-5 py-4 text-sm sm:max-xl:grid-cols-4">
      {facts.map(
        ([name, value]) =>
          value && (
            <div key={name} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{name}</dt>
              <dd className="figure mt-0.5 wrap-anywhere">{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}
