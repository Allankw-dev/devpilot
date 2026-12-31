import { Bot } from "lucide-react";

import { cn } from "@/lib/utils";

/** The first letters of a name: "Maya Chen" MC, "trivera" TR, "ada@example.com" AD. */
export function initials(name: string): string {
  const words = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

/** A person or a bot as a small disc. Decorative: the name always stands beside it. */
export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-foreground/10 text-[0.5625rem] font-semibold leading-none text-foreground",
        className,
      )}
    >
      {name.endsWith("[bot]") ? <Bot className="h-[62%] w-[62%]" /> : initials(name)}
    </span>
  );
}
