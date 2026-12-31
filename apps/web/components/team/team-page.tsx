"use client";

import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { AuditLog } from "@/components/team/audit-log";
import { People } from "@/components/team/people";
import { Teams } from "@/components/team/teams";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";

export function TeamPage() {
  const { org } = useWorkspace();
  if (!org) {
    return (
      <>
        <PageHeader title="Team" />
        <EmptyState
          title="No workspace yet"
          action={
            <Link href="/dashboard" className={buttonVariants({ variant: "primary" })}>
              Create a workspace
            </Link>
          }
        >
          People and teams belong to a workspace.
        </EmptyState>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Team" description={`Who is in ${org.name}, and what each of them can do.`} />
      {/* Another workspace starts afresh: an address half typed for one must not be sent from the other. */}
      <div key={org.id} className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <People orgId={org.id} />
        {/* The teams stay beside the people while a long list goes by. */}
        <div className="min-w-0 xl:sticky xl:top-22">
          <Teams orgId={org.id} />
        </div>
        <AuditLog orgId={org.id} />
      </div>
    </>
  );
}
