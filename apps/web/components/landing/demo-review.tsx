import { CodeText } from "@/components/landing/demo-code";
import { CHANGED_FILE, FINDING } from "@/components/landing/hero-story";
import { at } from "@/components/landing/play";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const FIRST = CHANGED_FILE.rows.findIndex((row) => row.number === "4");
const LINES = CHANGED_FILE.rows.slice(FIRST, FIRST + 5);
const CHANGE = {
  added: { sign: "+", look: "bg-success/12", color: "text-success" },
  removed: { sign: "−", look: "bg-danger/12", color: "text-danger" },
};

/** The hero's change as a review sees it: the diff, then the finding about one of its lines. */
export function ReviewDemo() {
  return (
    <>
      <p className="font-mono text-xs text-muted-foreground">{CHANGED_FILE.name}</p>
      <div className="mt-3 font-mono text-[0.7rem] leading-5 sm:text-xs sm:leading-6">
        {LINES.map((row, i) => {
          const change = row.change && CHANGE[row.change];
          return (
            <div
              key={i}
              className={cn("play -mx-4 flex gap-2 px-4 sm:-mx-6 sm:px-6", change?.look)}
              style={at(i * 70, "translateX(-12px)")}
            >
              <span className="w-4 shrink-0 text-right text-muted-foreground">{row.number}</span>
              <span className={cn("w-2 shrink-0", change?.color)}>{change?.sign}</span>
              <CodeText>{row.code}</CodeText>
            </div>
          );
        })}
      </div>
      <div
        className="play relative mt-4 rounded-md border border-border-strong bg-elevated p-4"
        style={at(650, "translateY(36px) scale(0.96)")}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="warning">{FINDING.severity}</Badge>
          <span className="font-mono text-xs text-muted-foreground">{FINDING.place}</span>
          <span className="play" style={at(1250, "scale(0.6)")}>
            <Badge tone="success">location verified</Badge>
          </span>
        </div>
        <p className="mt-2.5 font-medium">{FINDING.title}</p>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Sessions are now refused while they are still valid, and accepted once they have expired.
        </p>
        <div className="play mt-3 border-l-2 border-primary pl-3 text-sm" style={at(1550, "translateX(-12px)")}>
          <p className="text-xs text-muted-foreground">Suggestion</p>
          <p className="mt-0.5">
            Turn the comparison back: <code className="font-mono text-xs">session.expires &lt; Date.now()</code>
          </p>
        </div>
      </div>
    </>
  );
}
