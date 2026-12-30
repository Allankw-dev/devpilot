"use client";

import { PageError, type PageErrorProps } from "@/components/page-error";

// Sign-in, invitations and the GitHub callback, or the app's frame itself, crashed.
export default function RootError(props: PageErrorProps) {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16 sm:py-24">
      <PageError {...props} />
    </main>
  );
}
