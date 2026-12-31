export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="font-display text-[2.25rem] font-normal leading-[1.05] tracking-[-0.012em] sm:text-[2.625rem]">{title}</h1>
        {description && <p className="mt-2 max-w-[68ch] text-[0.9375rem] leading-6 text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 pb-1">{actions}</div>}
    </div>
  );
}
