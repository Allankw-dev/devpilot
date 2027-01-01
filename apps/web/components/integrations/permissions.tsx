import { Check } from "lucide-react";
import Link from "next/link";

import { Card, CardHeader } from "@/components/ui/card";
import { config } from "@/lib/config";

/** What the GitHub App asks for (docs/GITHUB.md), and what each part is for. */
const READS: readonly { what: string; name: string; use: React.ReactNode }[] = [
  { what: "Code", name: "Contents: read", use: "Search, the assistant, the dependency map and reviews" },
  { what: "Pull requests", name: "Pull requests: read", use: "Reviews, Impact and merge briefs" },
  { what: "Issues", name: "Issues: read", use: "The issue list and plans for an issue" },
  {
    what: "CI runs and their logs",
    name: "Actions: read",
    use: (
      <>
        Explaining failed runs on the{" "}
        <Link href="/ci-cd" className="text-primary hover:underline">
          CI/CD page
        </Link>
      </>
    ),
  },
  { what: "Repository details", name: "Metadata: read", use: "Names, languages and who owns what" },
];

export function Permissions() {
  return (
    <Card className="min-w-0">
      <CardHeader title="What DevPilot may do on GitHub" className="px-5" description="It only reads, with one exception that you control." />
      <ul aria-label="DevPilot may read" className="divide-y divide-border border-t border-border">
        {READS.map(({ what, name, use }) => (
          <li key={name} className="flex gap-3 px-5 py-3">
            <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="font-medium">{what}</span>
                <code className="font-mono text-xs text-muted-foreground">{name}</code>
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">{use}</p>
            </div>
          </li>
        ))}
      </ul>
      <div className="border-t border-border bg-elevated/60 px-5 py-4 text-sm">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="font-medium">Posting a merge brief</span>
          <code className="font-mono text-xs text-muted-foreground">Pull requests: write</code>
        </p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          The one thing DevPilot can write, and off by default. An admin has to allow it for the repository, and a person confirms each comment.{" "}
          <a href={`${config.repoUrl}/blob/main/docs/GITHUB.md`} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
            More about these permissions
          </a>
        </p>
      </div>
    </Card>
  );
}
