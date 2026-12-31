import { at } from "@/components/landing/play";
import { Badge } from "@/components/ui/badge";
import { CATEGORY_LABEL } from "@/lib/ci-markdown";

const LINE = "-mx-4 px-4 sm:-mx-6 sm:px-6";

/** A failed build: a line that looks like a credential is covered first, then the cause is read from the lines that show it. */
export function CiDemo() {
  return (
    <>
      <div className="font-mono text-[0.7rem] leading-5 text-muted-foreground sm:text-xs sm:leading-6">
        <p className="play" style={at(0, "translateY(10px)")}>
          Run npm run typecheck
        </p>
        <p className="play relative" style={at(120, "translateY(10px)")}>
          <span aria-hidden className="absolute inset-y-1 left-0 w-3/5 rounded-sm bg-border-strong" />
          <span className="play-wipe relative block bg-card text-warning" style={at(800)}>
            [line withheld: looked like a credential]
          </span>
        </p>
        <p className="play" style={at(240, "translateY(10px)")}>
          &gt; tsc --noEmit
        </p>
        <div className={`play relative text-foreground ${LINE}`} style={at(360, "translateY(10px)")}>
          <span aria-hidden className="play-wipe absolute inset-0 border-l-2 border-primary bg-primary/15" style={at(1300)} />
          <p className="relative break-words">
            avatar.tsx(14,9): error TS2322: Type &apos;string | null&apos; is not assignable to type &apos;string&apos;.
          </p>
        </div>
        <p className="play" style={at(480, "translateY(10px)")}>
          Error: Process completed with exit code 2.
        </p>
      </div>
      <div
        className="play mt-4 rounded-md border border-border-strong bg-elevated p-4"
        style={at(1750, "translateY(36px) scale(0.96)")}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="primary">{CATEGORY_LABEL.lint_or_types}</Badge>
          <Badge tone="success">quote found in the log</Badge>
        </div>
        <p className="mt-2.5 font-medium">The type check failed in avatar.tsx</p>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          The new photo can be missing, but line 14 passes it on as if it were always there. Give it a fallback picture.
        </p>
      </div>
    </>
  );
}
