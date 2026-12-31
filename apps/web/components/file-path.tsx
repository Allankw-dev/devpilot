import { cn } from "@/lib/utils";

/** A path with its folder quiet and its file name clear. Selecting it copies the whole path. */
export function FilePath({ path, className }: { path: string; className?: string }) {
  const cut = path.lastIndexOf("/") + 1;
  return (
    <span className={cn("min-w-0 font-mono text-[0.8125rem] wrap-anywhere", className)}>
      {cut > 0 && <span className="text-muted-foreground">{path.slice(0, cut)}</span>}
      <span className="font-medium">{path.slice(cut)}</span>
    </span>
  );
}
