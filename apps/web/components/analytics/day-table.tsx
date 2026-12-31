import { ChevronRight } from "lucide-react";

import { Card } from "@/components/ui/card";
import { type ActivityDay, isQuiet } from "@/lib/analytics";

const HEADS = ["Passed", "Failed", "Reviews", "CI analyses", "AI calls", "Failed requests", "Tokens"];

/** The same days as numbers, the newest first. Days on which nothing happened are only counted. */
export function DayTable({ days }: { days: ActivityDay[] }) {
  const busy = days.filter((d) => !isQuiet(d)).reverse();
  const quiet = days.length - busy.length;
  return (
    <Card>
      <details className="opens">
        <summary className="flex cursor-pointer items-center gap-2 px-5 py-3.5 text-[0.9375rem] font-semibold hover:bg-foreground/[0.035] focus-visible:-outline-offset-2">
          <ChevronRight aria-hidden className="turns h-4 w-4 text-muted-foreground" />
          Every day in numbers
        </summary>
        <div className="overflow-x-auto border-t border-border px-5 pb-2">
          <table className="w-full whitespace-nowrap text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="py-2 text-left">Day (UTC)</th>
                {HEADS.map((head) => (
                  <th key={head} scope="col" className="py-2 pl-4 text-right">{head}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {busy.map((d) => (
                <tr key={d.day} className="border-b border-border last:border-0">
                  <th scope="row" className="py-1.5 text-left font-normal">{d.day}</th>
                  {[d.passed, d.failed, d.reviews, d.ciAnalyses, d.ai?.calls, d.ai?.failed, d.ai && d.ai.sent + d.ai.received].map((n, i) => (
                    <td key={HEADS[i]} className={n ? "py-1.5 pl-4 text-right" : "py-1.5 pl-4 text-right text-muted-foreground"}>
                      {n?.toLocaleString() ?? "–"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {quiet > 0 && <p className="py-2 text-xs text-muted-foreground">{quiet === 1 ? "Nothing happened on 1 other day." : `Nothing happened on ${quiet} other days.`}</p>}
        </div>
      </details>
    </Card>
  );
}
