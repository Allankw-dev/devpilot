import Link from "next/link";

import { SeverityBadge } from "@/components/severity-badge";
import { Card, CardHeader } from "@/components/ui/card";
import type { Analytics } from "@/lib/api";

const BAR = { critical: "bg-danger", high: "bg-warning", medium: "bg-foreground/75", low: "bg-foreground/45", info: "bg-foreground/30" };

/** What the finished reviews found, the most serious first. A severity that wasn't found is said too: none is news. */
export function Findings({ activity }: { activity: Analytics }) {
  const found = activity.findings_by_severity;
  const all = found.reduce((sum, f) => sum + f.count, 0);
  const longest = Math.max(1, ...found.map((f) => f.count));
  const reviews = activity.reviews_finished;

  return (
    <Card>
      <CardHeader
        title="What the reviews found"
        className="px-5"
        description={
          reviews === 0
            ? undefined
            : `${all.toLocaleString()} ${all === 1 ? "finding" : "findings"} in ${reviews.toLocaleString()} ${reviews === 1 ? "review" : "reviews"}.`
        }
        action={
          <Link href="/code-reviews" className="shrink-0 rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline">
            Code reviews
          </Link>
        }
      />
      {reviews === 0 ? (
        <p className="border-t border-border px-5 py-6 text-sm text-muted-foreground">No finished reviews in the last {activity.days} days.</p>
      ) : (
        <ul className="border-t border-border px-5 py-2">
          {found.map((f, i) => (
            <li key={f.severity} className="figure grid grid-cols-[5.5rem_minmax(0,1fr)_2.5rem] items-center gap-3 py-2 text-sm">
              <span>
                <SeverityBadge severity={f.severity} />
              </span>
              <span aria-hidden className="h-2">
                {f.count > 0 && (
                  <span
                    className={`grow-across block h-full rounded-r-sm ${BAR[f.severity]}`}
                    style={{ width: `${(f.count / longest) * 100}%`, "--i": i } as React.CSSProperties}
                  />
                )}
              </span>
              <span className={f.count === 0 ? "text-right text-muted-foreground" : "text-right font-medium"}>{f.count.toLocaleString()}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
