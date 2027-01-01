"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api, type ServiceStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

function Row({ label, status }: { label: string; status: ServiceStatus }) {
  const ok = status === "ok";
  return (
    <li className="flex items-center justify-between py-3">
      <span>{label}</span>
      <span className={cn("font-medium", ok ? "text-success" : "text-danger")}>
        {ok ? "Connected" : "Unreachable"}
      </span>
    </li>
  );
}

const HEALTH = { queryKey: ["health"], queryFn: () => api.health() } as const;

/** Asks the server once, so that one on a free plan, asleep until then, is starting while someone signs in. */
export function WakeServer() {
  useQuery(HEALTH);
  return null;
}

/** The status in a box that asks only once it is opened: every question wakes a free server, and its hours are limited. */
export function StatusBox() {
  const [opened, setOpened] = useState(false);
  return (
    <details onToggle={(e) => e.currentTarget.open && setOpened(true)} className="w-full max-w-xs rounded-lg border border-border bg-card px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium">Service status</summary>
      <div className="mt-3">{opened && <SystemStatus />}</div>
    </details>
  );
}

export function SystemStatus() {
  const { data, isPending, isError, refetch } = useQuery({
    ...HEALTH,
    // No timer: asking every few seconds would keep a server on a free plan awake for as long as the
    // page is open. It asks again when someone comes back to the page.
  });

  if (isPending) return <p className="text-muted-foreground">Checking services…</p>;

  if (isError || !data) {
    return (
      <div role="alert" className="space-y-3">
        <p className="text-danger">
          Can’t reach the server. It may be starting up, which can take a minute or two. If you run it yourself, check
          that the API is running.
        </p>
        <button
          onClick={() => refetch()}
          className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <ul className="divide-y divide-border border-y border-border">
      <Row label="API" status="ok" />
      <Row label="Database" status={data.database} />
      <Row label="Redis" status={data.redis} />
    </ul>
  );
}
