import type { Metadata } from "next";
import Link from "next/link";

import { ExampleReview } from "@/components/example/example-review";
import { SiteFooter, SiteHeader } from "@/components/landing/site-frame";
import { buttonVariants } from "@/components/ui/button";
import { config } from "@/lib/config";
import { siteUrl } from "@/lib/site";
import { cn } from "@/lib/utils";

const title = `Example AI pull request review by ${config.productName}`;
const description = "Open a finished review without signing in: which files to read first, what the change can break, two real bugs, and one finding that is wrong.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: siteUrl ? { canonical: "/example" } : undefined,
  openGraph: { type: "website", url: "/example", siteName: config.productName, title, description },
  twitter: { card: "summary_large_image" },
  robots: { index: siteUrl !== null, follow: siteUrl !== null },
};

const WHAT_IS_REAL = [
  ["Made up", "The shop, the change and the three findings. We wrote them, and no AI was asked."],
  ["Worked out by DevPilot", "The reading order, what depends on what, and whether each finding’s lines are in the change."],
  ["The same as in the app", "Every part of this page. Nothing here is saved or sent anywhere."],
] as const;

export default function ExamplePage() {
  return (
    <div className="min-h-screen">
      <div className="sidebar-ink bg-sidebar">
        <SiteHeader />
        <section className="rise mx-auto max-w-6xl px-6 pb-14 pt-8 lg:pb-16 lg:pt-12">
          <h1 className="max-w-3xl font-display text-5xl font-normal leading-[1.02] tracking-[-0.02em] sm:text-6xl">A small change with two bugs in it. Where would you look first?</h1>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted-foreground">
            A pull request lets people stay signed in for 30 days. It changes five files and looks harmless. This is the page {config.productName} shows you before you merge it.
          </p>
          <dl className="mt-10 grid gap-x-10 gap-y-5 border-t border-border pt-6 text-sm sm:grid-cols-3">
            {WHAT_IS_REAL.map(([term, text]) => (
              <div key={term}>
                <dt className="font-medium">{term}</dt>
                <dd className="mt-1 leading-relaxed text-muted-foreground">{text}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>

      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-14">
        <ExampleReview />
      </main>

      <section aria-labelledby="your-own" className="border-y border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-end justify-between gap-x-12 gap-y-6 px-6 py-14">
          <div className="max-w-2xl">
            <h2 id="your-own" className="font-display text-4xl font-normal tracking-tight">
              Now one of your own
            </h2>
            <p className="mt-3 leading-relaxed text-muted-foreground">
              You need a GitHub account and a small repository. {config.productName} reads it and can’t push or merge. The reading order and the impact work without an AI key; for findings you add your
              own.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link href="/login" className={cn(buttonVariants({ variant: "primary" }), "h-10 px-5")}>
              Sign in
            </Link>
            <a href={config.guideUrl} className={cn(buttonVariants(), "h-10 px-5")}>
              Getting started
            </a>
          </div>
        </div>
      </section>
      <SiteFooter />
    </div>
  );
}
