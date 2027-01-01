"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ErrorState } from "@/components/ui/states";
import { ApiError, workspaceApi, type OrgWithRole } from "@/lib/api";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

/** How many characters of `name` have been typed, from the first on. */
export function matching(name: string[], typed: string[]): number {
  const first = name.findIndex((letter, i) => typed[i] !== letter);
  return first === -1 ? name.length : first;
}

/** The words to type before something is deleted. They turn red letter by letter. `anyCase`: for an address, where capitals don't count. */
export function ToType({ text, typed, anyCase = false }: { text: string; typed: string; anyCase?: boolean }) {
  const letters = Array.from(text);
  const done = anyCase ? matching(Array.from(text.toLowerCase()), Array.from(typed.toLowerCase())) : matching(letters, Array.from(typed));
  return (
    <strong className="wrap-anywhere">
      {letters.map((letter, i) => (
        <span key={i} className={cn("transition-colors duration-(--time-quick)", i < done && "text-danger underline decoration-2 underline-offset-4")}>
          {letter}
        </span>
      ))}
    </strong>
  );
}

/** Deleting the workspace (owners only). The button works once its whole name has been typed. */
export function DeleteWorkspace({ org }: { org: OrgWithRole }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const first = useRef<HTMLButtonElement>(null);
  const remove = useMutation({
    mutationFn: async () => workspaceApi.remove(await accessToken(), org.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      router.push("/dashboard");
    },
  });
  const sure = typed === org.name;
  const takeBack = () => {
    setOpen(false);
    setTyped("");
    remove.reset();
    requestAnimationFrame(() => first.current?.focus());
  };

  return (
    <Card className="min-w-0">
      <CardHeader
        title="Delete this workspace"
        className="px-5"
        description="Removes its GitHub connections, synced data, reviews, analyses and usage records. This can’t be undone. The GitHub app stays installed on GitHub until you remove it there."
      />
      <div className="px-5 pb-5 pt-1">
        {!open ? (
          <Button ref={first} size="sm" className="border-danger/60 text-danger hover:border-danger" onClick={() => setOpen(true)}>
            Delete workspace…
          </Button>
        ) : (
          <form
            className="arrive space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (sure) remove.mutate();
            }}
            onKeyDown={(e) => e.key === "Escape" && !remove.isPending && takeBack()}
          >
            <label htmlFor="confirm-delete" className="block text-sm">
              Type <ToType text={org.name} typed={typed} /> to confirm
            </label>
            <Input id="confirm-delete" autoFocus value={typed} autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" className="border-danger text-danger" disabled={!sure || remove.isPending}>
                {remove.isPending ? "Deleting…" : "Delete workspace"}
              </Button>
              <Button variant="ghost" onClick={takeBack} disabled={remove.isPending}>
                Keep it
              </Button>
            </div>
            {remove.isError && <ErrorState>{remove.error instanceof ApiError ? remove.error.message : "Could not delete the workspace."}</ErrorState>}
          </form>
        )}
      </div>
    </Card>
  );
}
