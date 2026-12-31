"use client";

import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

import { withoutDetails } from "@/lib/visit-address";

/**
 * Counts visits and measures loading times with Vercel (docs/MARKETING.md). Without cookies, and without anything that names a person, a
 * repository or a search. Only the live site at Vercel shows it: `app/layout.tsx`.
 */
export function VisitCounter() {
  return (
    <>
      <Analytics beforeSend={withoutDetails} />
      {/* One measurement for each page load: moving between pages would use up the free allowance many times faster. */}
      <SpeedInsights beforeSend={withoutDetails} softNavs={false} />
    </>
  );
}
