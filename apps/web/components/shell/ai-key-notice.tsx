"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useWorkspace } from "@/components/shell/workspace-provider";
import { buttonVariants } from "@/components/ui/button";
import { aiApi } from "@/lib/api";
import { isAdmin } from "@/lib/roles";
import { accessToken } from "@/lib/supabase/token";

// Pages that need AI. Integrations has its own message, next to the form.
const AI_PAGES = ["/dashboard", "/code-reviews", "/ci-cd", "/assistant", "/search"];

/** A workspace without an AI key is told so before someone clicks Review, not by the error after. */
export function AiKeyNotice() {
  const { org } = useWorkspace();
  const pathname = usePathname();
  const needsAi = AI_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`));
  const status = useQuery({
    queryKey: ["org", org?.id, "ai"],
    queryFn: async () => aiApi.status(await accessToken(), org!.id),
    enabled: !!org && needsAi,
  });
  const ai = status.data;
  if (!org || !needsAi || !ai || ai.configured || !ai.own_keys_available) return null;

  const admin = isAdmin(org.role);
  return (
    <aside
      aria-label="AI key needed"
      className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-border-strong bg-elevated px-4 py-3 text-sm"
    >
      <p className="min-w-0 flex-1 basis-64">
        <span className="font-medium">This workspace has no AI key yet.</span>{" "}
        <span className="text-muted-foreground">
          {admin ? "Add one" : "Ask a workspace admin to add one"} to use reviews, CI analysis, code search and Ask. The
          dependency map, Impact and merge briefs work without it.
        </span>
      </p>
      {admin && (
        <Link href="/integrations" className={buttonVariants({ variant: "outline", size: "sm" })}>
          Add a key
        </Link>
      )}
    </aside>
  );
}
