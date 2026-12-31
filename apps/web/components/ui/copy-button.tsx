"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

type State = "idle" | "copied" | "failed";
const WORDS: Record<Exclude<State, "idle">, string> = { copied: "Copied", failed: "Couldn’t copy" };

/** Copies what `text` returns and says whether it worked. `label` names it when several of them stand on one page. */
export function CopyButton({ text, label, children }: { text: () => string; label?: string; children: string }) {
  const [state, setState] = useState<State>("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  const Icon = state === "copied" ? Check : Copy;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setState("copied");
    } catch {
      setState("failed"); // the browser refused (no focus), or has no clipboard at all (plain http)
    }
  };
  return (
    <Button size="sm" onClick={copy} aria-label={state === "idle" ? label : undefined}>
      <Icon key={state} aria-hidden className="arrive h-3.5 w-3.5" />
      <span aria-live="polite">{state === "idle" ? children : WORDS[state]}</span>
    </Button>
  );
}
