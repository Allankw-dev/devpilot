"use client";

import { Plus } from "lucide-react";
import { useRef, useState } from "react";

import { Avatar } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import type { Role } from "@/lib/api";
import { includesRole, ROLE_ADDS, ROLE_LABEL, ROLES } from "@/lib/roles";
import { useWalk } from "@/lib/use-walk";
import { cn } from "@/lib/utils";

/** Someone standing on the stairs. */
export type Standing = { id: string; name: string; role: Role; kind: "you" | "member" | "invited" | "expired" };

const NOTE: Record<Standing["kind"], string> = { you: ", you", member: "", invited: ", invited", expired: ", invitation expired" };
const ROOM = 5; // discs that fit on the narrowest step

/**
 * Where each step lies on a wide block: the people stand in the row above it, and it runs on to the right under the higher ones.
 * Wide starts at 54rem, so that a 1280px screen still gets it beside its scroll bar, and five people fit on a step.
 */
const PLACE: Record<Role, string> = {
  owner: "@min-[54rem]:col-start-4 @min-[54rem]:row-start-1",
  admin: "@min-[54rem]:col-start-3 @min-[54rem]:row-start-2",
  member: "@min-[54rem]:col-start-2 @min-[54rem]:row-start-3",
  viewer: "@min-[54rem]:col-start-1 @min-[54rem]:row-start-4",
};
/** The people keep to the part of the step nobody stands above. */
const TREAD: Record<Role, string> = { owner: "@min-[54rem]:w-full", admin: "@min-[54rem]:w-1/2", member: "@min-[54rem]:w-1/3", viewer: "@min-[54rem]:w-1/4" };
/** On a narrow block the steps lie under each other, each a little longer. */
const INDENT: Record<Role, string> = { owner: "ml-12 @xl:ml-36", admin: "ml-8 @xl:ml-24", member: "ml-4 @xl:ml-12", viewer: "ml-0" };

const DISC = "h-9 w-9 text-xs ring-2 ring-sidebar";

function Person({ person }: { person: Standing }) {
  const waiting = person.kind === "invited" || person.kind === "expired";
  return (
    <a
      href={`#person-${person.id}`}
      data-walker={person.id}
      aria-label={`${person.name}${NOTE[person.kind]}`}
      className="group/disc relative -ml-1 rounded-full first:ml-0 hover:z-10 focus-visible:z-10"
    >
      <Avatar
        name={person.name}
        className={cn(
          DISC,
          "bg-border-strong transition-transform duration-(--time-quick) group-hover/disc:-translate-y-0.5",
          person.kind === "you" && "bg-primary text-primary-foreground",
          waiting && "border border-dashed border-foreground/60 bg-sidebar text-muted-foreground",
        )}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute bottom-full left-0 z-20 mb-1.5 whitespace-nowrap rounded-sm bg-foreground px-1.5 py-0.5 text-xs text-sidebar opacity-0 transition-opacity duration-(--time-quick) group-hover/disc:opacity-100 group-focus-visible/disc:opacity-100"
      >
        {person.name}
        {NOTE[person.kind]}
      </span>
    </a>
  );
}

/**
 * The roles as steps, each a slab lying on the ones it includes, with the people who have it standing on it. The steps up to `lit` are
 * colored: that is all this role can do. `newcomer` is the person being invited, and `onPick` lets a step be chosen for them.
 */
export function Stairs({
  people,
  lit,
  newcomer,
  pickable = [],
  onPick,
  children,
}: {
  people: Standing[] | undefined;
  lit: Role;
  newcomer?: { name: string; role: Role };
  pickable?: readonly Role[];
  onPick?: (role: Role) => void;
  children?: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [looked, setLooked] = useState<Role | null>(null);
  useWalk(box);
  const upTo = looked ?? lit;

  return (
    <div ref={box} className="@container relative px-4 pb-4 pt-5 sm:px-5 sm:pb-5">
      <div className="grid grid-cols-1 gap-y-1 @min-[54rem]:grid-cols-4 @min-[54rem]:grid-rows-[repeat(5,auto)]">
        <div className="pb-5 @min-[54rem]:col-span-2 @min-[54rem]:col-start-1 @min-[54rem]:row-span-2 @min-[54rem]:row-start-1 @min-[54rem]:pr-8">{children}</div>
        <ol aria-label="Roles, from the one that can do most" className="contents">
          {[...ROLES].reverse().map((role) => {
            const here = people?.filter((p) => p.role === role).sort((a, b) => Number(b.kind === "you") - Number(a.kind === "you"));
            // One too many still fits where the "+1" would stand, so nobody is counted who could be shown.
            const shown = here && here.length > ROOM ? here.slice(0, ROOM - 1) : here;
            const more = (here?.length ?? 0) - (shown?.length ?? 0);
            const step = ROLES.indexOf(role);
            const on = includesRole(upTo, role);
            const face = (
              <>
                <span className="flex items-baseline gap-2 text-sm font-medium text-foreground">
                  {ROLE_LABEL[role]}
                  {here && <span className="figure text-xs font-normal text-foreground/75">{here.length}</span>}
                </span>
                <span className="mt-0.5 block text-xs leading-4.5 text-foreground/75">
                  {step > 0 && <span className="sr-only">Everything below, and: </span>}
                  {ROLE_ADDS[role]}
                </span>
              </>
            );
            const slab = cn(
              "grow-across pointer-events-auto block min-h-17 w-full rounded-sm border-b-3 border-t px-3.5 py-2.5 text-left transition-colors duration-(--time-quick)",
              on ? "border-b-primary/45 border-t-primary/70 bg-primary/24" : "border-b-foreground/20 border-t-foreground/20 bg-foreground/8",
            );
            const look = { onPointerEnter: () => setLooked(role), onPointerLeave: () => setLooked(null) };
            // The color climbs from the first step up.
            const timing = { "--i": step * 2, transitionDelay: `${on ? step * 45 : 0}ms` } as React.CSSProperties;
            return (
              <li
                key={role}
                className={cn("pointer-events-none grid min-w-0 content-between gap-y-1.5 pt-1.5 @min-[54rem]:col-end-5 @min-[54rem]:row-span-2 @min-[54rem]:ml-0 @min-[54rem]:grid-rows-subgrid", INDENT[role], PLACE[role])}
              >
                <div
                  className={cn("arrive pointer-events-auto flex min-h-9 items-end self-end pl-2", TREAD[role])}
                  style={{ animationDelay: `${160 + step * 80}ms` }}
                >
                  {here && shown ? (
                    <>
                      {shown.map((p) => (
                        <Person key={p.id} person={p} />
                      ))}
                      {more > 0 && <span className="figure ml-1.5 self-center text-xs text-muted-foreground">+{more}</span>}
                      {newcomer?.role === role && (
                        <span
                          aria-hidden
                          data-walker="newcomer"
                          className={cn(
                            "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-dashed border-primary text-primary",
                            here.length > 0 && "ml-1.5",
                          )}
                        >
                          {newcomer.name ? <Avatar name={newcomer.name} className="h-full w-full bg-transparent text-xs text-primary" /> : <Plus className="h-4 w-4" />}
                        </span>
                      )}
                    </>
                  ) : (
                    <Skeleton className="h-9 w-9 rounded-full" />
                  )}
                </div>
                {onPick && pickable.includes(role) ? (
                  <button type="button" aria-pressed={newcomer?.role === role} onClick={() => onPick(role)} className={cn(slab, !on && "hover:bg-foreground/14")} style={timing} {...look}>
                    {face}
                  </button>
                ) : (
                  <div className={slab} style={timing} {...look}>
                    {face}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
