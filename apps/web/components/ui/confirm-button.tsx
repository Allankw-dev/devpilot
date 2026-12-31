"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";

/**
 * A button for what can't be undone: the first press asks, the second does it. Escape, or moving on, takes the question back.
 * `children` names the action, `confirm` says it again in full. `label` names it when several stand on one page, `keep` is the way back.
 */
export function ConfirmButton({
  children,
  question,
  confirm,
  label,
  keep = "Keep it",
  busy,
  onConfirm,
}: {
  children: React.ReactNode;
  question: string;
  confirm: string;
  label?: string;
  keep?: string;
  busy?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  if (!asking)
    return (
      <Button ref={first} size="sm" aria-label={label} onClick={() => setAsking(true)} disabled={busy}>
        {children}
      </Button>
    );
  const takeBack = () => {
    setAsking(false);
    requestAnimationFrame(() => first.current?.focus());
  };
  return (
    <span
      role="group"
      aria-label={question}
      className="arrive flex flex-wrap items-center gap-2"
      onKeyDown={(e) => e.key === "Escape" && takeBack()}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setAsking(false)}
    >
      <span className="text-xs text-muted-foreground">{question}</span>
      <Button
        size="sm"
        autoFocus
        className="border-danger/60 text-danger hover:border-danger"
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {confirm}
      </Button>
      <Button size="sm" variant="ghost" onClick={takeBack}>
        {keep}
      </Button>
    </span>
  );
}
