"use client";

import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/instrument-serif/400.css";

import { PageError, type PageErrorProps } from "@/components/page-error";
import { config } from "@/lib/config";
import { readTheme } from "@/lib/theme";

import "./globals.css";

// The root layout itself crashed. This page replaces it, so it brings its own document and styles.
export default function GlobalError(props: PageErrorProps) {
  return (
    <html lang="en" className={readTheme() === "dark" ? "dark" : undefined} suppressHydrationWarning>
      <body>
        <title>{config.productName}</title>
        <main className="mx-auto max-w-2xl px-6 py-16 sm:py-24">
          <PageError {...props} />
        </main>
      </body>
    </html>
  );
}
