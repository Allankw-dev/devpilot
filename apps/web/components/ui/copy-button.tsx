"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

type State = "idle" | "copied" | "failed";
const WORDS: Record<Exclude<State, "idle">, string> = { copied: "Copied", failed: "Couldn’t copy" };

/** Copies what `text` returns and says whether it worked. */
export function CopyButton({ text, children }: { text: () => string; children: string }) {
  const [state, setState] = useState<State>("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  const Icon = state === "copied" ? Check : Copy;
  return (
    <Button
      size="sm"
      onClick={() =>
        navigator.clipboard.writeText(text()).then(
          () => setState("copied"),
          () => setState("failed"), // the browser refused, for example without focus or over plain http
        )
      }
    >
      <Icon key={state} aria-hidden className="arrive h-3.5 w-3.5" />
      <span aria-live="polite">{state === "idle" ? children : WORDS[state]}</span>
    </Button>
  );
}
