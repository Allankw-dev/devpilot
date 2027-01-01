"use client";

import Link from "next/link";
import { useState } from "react";

import { AiKeys, type Editing } from "@/components/integrations/ai-keys";
import { Permissions } from "@/components/integrations/permissions";
import { Wiring } from "@/components/integrations/wiring";
import { PageHeader } from "@/components/page-header";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { isAdmin as mayManage } from "@/lib/roles";

function Connections({ orgId, isAdmin }: { orgId: string; isAdmin: boolean }) {
  const [editing, setEditing] = useState<Editing>(null);
  return (
    <div className="grid gap-6">
      <Wiring orgId={orgId} isAdmin={isAdmin} onAddKey={() => setEditing("new")} />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <AiKeys orgId={orgId} isAdmin={isAdmin} editing={editing} onEdit={setEditing} />
        <Permissions />
      </div>
    </div>
  );
}

export function IntegrationsPage() {
  const { org } = useWorkspace();
  if (!org) {
    return (
      <>
        <PageHeader title="Integrations" />
        <EmptyState
          title="No workspace yet"
          action={
            <Link href="/dashboard" className={buttonVariants({ variant: "primary" })}>
              Create a workspace
            </Link>
          }
        >
          GitHub and AI are connected to a workspace.
        </EmptyState>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Integrations" description={`What ${org.name} is connected to. Secret values are never shown here.`} />
      {/* Another workspace starts afresh: a key half typed for one must not be saved to the other. */}
      <Connections key={org.id} orgId={org.id} isAdmin={mayManage(org.role)} />
    </>
  );
}
