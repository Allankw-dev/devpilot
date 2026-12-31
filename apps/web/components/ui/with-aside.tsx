/** The work with a narrow column beside it that follows along. On a smaller window that column comes first. */
export function WithAside({ label, aside, children }: { label: string; aside: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_18rem] xl:gap-7">
      <aside aria-label={label} className="min-w-0 xl:sticky xl:top-22 xl:order-last">
        {aside}
      </aside>
      <div className="flex min-w-0 flex-col gap-6">{children}</div>
    </div>
  );
}
