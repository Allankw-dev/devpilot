"use client";

import Link from "next/link";
import { useEffect } from "react";

import { PageHeader } from "@/components/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { trackError } from "@/lib/error-tracking";

export interface PageErrorProps {
  error: unknown;
  retry: () => void;
}

/** Shown in place of a page that crashed. Never the error itself, which can hold data. */
export function PageError({ error, retry }: PageErrorProps) {
  useEffect(() => trackError(error), [error]);
  // Next.js gives errors from the web server a code, which finds them in its log.
  const code = error instanceof Error && "digest" in error ? String(error.digest) : null;
  return (
    <div role="alert">
      <PageHeader
        title="This page stopped working"
        description="Something went wrong while showing it. Try again, and if that doesn’t help, reload the page."
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={retry}>
          Try again
        </Button>
        <Link href="/dashboard" className={buttonVariants()}>
          Go to the dashboard
        </Link>
      </div>
      {code && (
        <p className="mt-6 text-sm text-muted-foreground">
          Error code <code className="font-mono text-foreground">{code}</code>
        </p>
      )}
    </div>
  );
}
