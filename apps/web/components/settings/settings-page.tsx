"use client";

import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { Appearance } from "@/components/settings/appearance";
import { DeleteAccount } from "@/components/settings/delete-account";
import { DeleteWorkspace } from "@/components/settings/delete-workspace";
import { Plan } from "@/components/settings/plan";
import { WorkspaceName } from "@/components/settings/workspace-name";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { Avatar } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";

function Account() {
  const { me } = useWorkspace();
  const { display_name: name, email } = me.user;
  return (
    <Card className="min-w-0">
      <CardHeader title="You" className="px-5" description="Your name and email come from your sign-in provider, so they can’t be changed here." />
      <div className="flex items-center gap-4 px-5 pb-5 pt-1">
        <Avatar name={name || email} className="h-12 w-12 text-base" />
        <div className="min-w-0 text-sm">
          <p className="truncate font-medium">{name || email}</p>
          <p className="mt-0.5 truncate text-muted-foreground">{name ? email : "No name set"}</p>
        </div>
      </div>
      <DeleteAccount email={email} />
    </Card>
  );
}

export function SettingsPage() {
  const { org } = useWorkspace();
  return (
    <>
      <PageHeader title="Settings" description={org ? `Your account and ${org.name}.` : "Your account."} />
      <div className="grid gap-6">
        {org && (
          <>
            {/* Another workspace starts afresh: a name half typed for one must not be saved to the other. */}
            <WorkspaceName key={org.id} org={org} />
            <Plan key={`plan-${org.id}`} org={org} />
          </>
        )}
        <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
          <Appearance />
          <div className="grid min-w-0 gap-6">
            <Account />
            {org?.role === "owner" && <DeleteWorkspace key={org.id} org={org} />}
            {!org && (
              <Card className="min-w-0">
                <CardHeader title="No workspace yet" className="px-5" description="Create a workspace on the dashboard to see its settings here." />
                <div className="px-5 pb-5 pt-1">
                  <Link href="/dashboard" className={buttonVariants({ variant: "primary" })}>
                    Open the dashboard
                  </Link>
                </div>
              </Card>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
