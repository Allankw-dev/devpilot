"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";

import { ChangedFiles } from "@/components/code-reviews/changed-files";
import { Impact } from "@/components/code-reviews/impact";
import { MergeBriefCard } from "@/components/code-reviews/merge-brief";
import { ReviewStanding, SECTIONS } from "@/components/code-reviews/review-standing";
import { WrongOne } from "@/components/example/wrong-one";
import { ReviewPanel } from "@/components/review-panel";
import { Avatar } from "@/components/ui/avatar";
import { Card } from "@/components/ui/card";
import { WithAside } from "@/components/ui/with-aside";
import type { Finding } from "@/lib/api";
import { EXAMPLE } from "@/lib/example-review";
import { bySeverity } from "@/lib/findings";

const ORG = "example";
const NEVER_OLD = { updatedAt: 8.64e15 }; // the last moment a Date can hold: these answers are never asked for again

/** A store that already has every answer these parts ask for, so nothing is fetched and no server is needed. */
function filled() {
  const { row, review, brief, impact, files } = EXAMPLE;
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false } } });
  const pull = ["org", ORG, "pull-request", row.id];
  client.setQueryData([...pull, "brief", "example"], brief, NEVER_OLD);
  client.setQueryData([...pull, "impact"], impact, NEVER_OLD);
  client.setQueryData([...pull, "files"], files, NEVER_OLD);
  client.setQueryData(["org", ORG, "review", row.id], review, NEVER_OLD);
  return client;
}

/** The app's own review page, with a made-up pull request. Its parts are the real ones, so it changes when the app does. */
export function ExampleReview() {
  const [client] = useState(filled);
  const [lookAt, setLookAt] = useState<{ finding: Finding }>();
  const { row, review } = EXAMPLE;
  const show = (finding: Finding) => setLookAt({ finding });
  return (
    <QueryClientProvider client={client}>
      <div className="mb-7">
        <h2 className="text-2xl font-medium tracking-[-0.01em] wrap-anywhere">{row.title}</h2>
        <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
          <Avatar name={row.author ?? ""} />
          {row.repository} #{row.number}, opened by {row.author}
        </p>
      </div>
      <WithAside label="How the review stands" aside={<ReviewStanding row={row} review={review} />}>
        <div id={SECTIONS.brief} className="scroll-mt-6">
          <MergeBriefCard orgId={ORG} prId={row.id} version="example" findings={review.findings} />
        </div>
        <Card id={SECTIONS.review} className="scroll-mt-6">
          <h2 className="border-b border-border px-4 py-4 text-[0.9375rem] font-semibold tracking-[-0.005em] sm:px-6">AI review</h2>
          <ReviewPanel orgId={ORG} row={row} canEdit={false} onShowInDiff={show} />
        </Card>
        <WrongOne findings={bySeverity(review.findings)} />
        <div id={SECTIONS.impact} className="scroll-mt-6">
          <Impact orgId={ORG} prId={row.id} />
        </div>
        <div id={SECTIONS.files} className="scroll-mt-6">
          <ChangedFiles orgId={ORG} prId={row.id} findings={review.findings} stale={false} lookAt={lookAt} />
        </div>
      </WithAside>
    </QueryClientProvider>
  );
}
