import Link from "next/link";
import { ViewTransition } from "react";

import { BrandMark } from "@/components/brand-mark";
import { HeroArt } from "@/components/hero-art";
import { LoginForm } from "@/components/login-form";
import { WakeServer } from "@/components/system-status";
import { config } from "@/lib/config";
import { privacy } from "@/lib/privacy";
import { supabaseConfigured } from "@/lib/supabase/env";

export const metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; deleted?: string }>;
}) {
  const { next, error, deleted } = await searchParams;

  return (
    <main className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <WakeServer />
      <section className="sidebar-ink hidden flex-col justify-between bg-sidebar p-10 lg:flex">
        <Link href="/" className="flex items-center gap-2.5">
          <BrandMark className="h-8 w-8" />
          <span className="text-sm font-semibold">{config.productName}</span>
        </Link>
        <div className="space-y-8">
          <ViewTransition name="hero-art" share="morph" default="none">
            <HeroArt className="mx-auto w-full max-w-lg" />
          </ViewTransition>
          <ul className="mx-auto max-w-lg space-y-3 text-sm text-muted-foreground">
            <li>
              <span className="font-medium text-foreground">Ask about your code.</span> Answers cite the files they came from, and the
              citations are checked.
            </li>
            <li>
              <span className="font-medium text-foreground">Review pull requests.</span> Findings are checked against the real diff.
            </li>
            <li>
              <span className="font-medium text-foreground">Understand failed CI.</span> Quoted log lines are matched to the real log.
            </li>
          </ul>
        </div>
        <p className="text-xs text-muted-foreground">
          Nothing is posted to GitHub unless you confirm it. Your code goes only to the AI provider you configure.
        </p>
      </section>

      <section className="flex items-center justify-center px-6 py-16">
        <div className="w-full max-w-sm">
          <Link href="/" className="text-sm text-muted-foreground hover:text-foreground lg:hidden">
            ← {config.productName}
          </Link>
          <h1 className="mt-4 font-display text-5xl font-normal leading-none tracking-tight lg:mt-0">Sign in</h1>
          {deleted && (
            <p role="status" className="arrive mt-4 rounded-md border border-success/40 bg-success/8 px-4 py-3 text-sm">
              Your account is deleted, and your sign-in with it.
            </p>
          )}
          <p className="mt-3 text-sm text-muted-foreground">
            Pick up where you left off.
            {privacy && (
              <>
                {" "}
                Before you share code, read{" "}
                <Link href="/privacy" className="text-primary underline underline-offset-2">
                  what is kept and who can read it
                </Link>
                .
              </>
            )}
          </p>
          <div className="mt-8">
            {supabaseConfigured ? (
              <LoginForm
                next={next}
                initialError={error === "auth" ? "Sign-in didn’t complete. Please try again." : undefined}
              />
            ) : (
              <div role="alert" className="space-y-2 text-sm">
                <p className="text-danger">Supabase isn’t configured yet.</p>
                <p className="text-muted-foreground">
                  Add <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
                  <code className="font-mono">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> to{" "}
                  <code className="font-mono">apps/web/.env.local</code>, then restart the dev server.
                  See <code className="font-mono">docs/AUTH.md</code>.
                </p>
                <p className="text-muted-foreground">
                  Running in Docker? Put them in the root <code className="font-mono">.env</code> instead and rebuild the
                  web image (<code className="font-mono">docker compose --profile app up -d --build</code>): they are
                  built into it. See <code className="font-mono">docs/SELF_HOSTING.md</code>.
                </p>
              </div>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
