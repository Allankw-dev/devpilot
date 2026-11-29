/** The DevPilot mark: a navigation arrow on a rounded square. Drawn in code so it follows the theme. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={className}>
      <rect width="32" height="32" rx="8" fill="hsl(var(--primary))" />
      <path d="M16 6.5 24.5 25 16 20.4 7.5 25Z" fill="hsl(var(--primary-foreground))" />
    </svg>
  );
}
