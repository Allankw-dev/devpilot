import { CircleDashed, FileQuestion, LoaderCircle, X } from "lucide-react";

import { IconTile } from "@/components/ui/row";
import type { ReviewBrief } from "@/lib/api";
import type { Tone } from "@/lib/labels";
import { cn } from "@/lib/utils";

const RISK: Record<"low" | "medium" | "high", { bars: number; tone: Tone }> = {
  low: { bars: 1, tone: "neutral" },
  medium: { bars: 2, tone: "warning" },
  high: { bars: 3, tone: "danger" },
};

/** How a pull request's review stands, as a small gauge. Low risk isn't green: a review never says that a change is safe. */
export function RiskMark({ review }: { review: ReviewBrief | null }) {
  const icon = "h-[1.125rem] w-[1.125rem]";
  if (!review || review.status === "cancelled") return <IconTile><CircleDashed className={icon} /></IconTile>;
  if (review.status === "queued" || review.status === "running")
    return <IconTile tone="primary"><LoaderCircle className={cn(icon, "motion-safe:animate-spin")} /></IconTile>;
  if (review.status === "failed") return <IconTile tone="danger"><X className={icon} /></IconTile>;
  if (!review.risk) return <IconTile><FileQuestion className={icon} /></IconTile>;
  const { bars, tone } = RISK[review.risk];
  return (
    <IconTile tone={tone}>
      <svg viewBox="0 0 18 18" className={icon} fill="currentColor">
        {[6, 10, 14].map((height, i) => (
          <rect key={height} x={2 + i * 5} y={16 - height} width="4" height={height} rx="1.25" opacity={i < bars ? 1 : 0.25} />
        ))}
      </svg>
    </IconTile>
  );
}
