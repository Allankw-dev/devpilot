"use client";

import { useEffect, useState } from "react";

const UNUSUALLY_LONG_MS = 5_000;

/** Explains a long first wait: a server on a free plan sleeps when nobody uses it. Shows nothing until the wait is unusual. */
export function SlowStartNote() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), UNUSUALLY_LONG_MS);
    return () => clearTimeout(id);
  }, []);
  if (!slow) return null;
  return (
    <span className="mt-2 block text-sm text-muted-foreground">
      If nobody used it for a while, the server may still be starting. That can take a minute or two.
    </span>
  );
}
