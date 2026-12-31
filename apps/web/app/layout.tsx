import "@fontsource/ibm-plex-sans/300.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";

import type { Metadata } from "next";

import { Providers } from "@/components/providers";
import { VisitCounter } from "@/components/visit-counter";
import { config } from "@/lib/config";
import { site, siteUrl } from "@/lib/site";
import { THEME_INIT_SCRIPT } from "@/lib/theme";

import "./globals.css";

export const metadata: Metadata = {
  metadataBase: siteUrl,
  title: { default: config.productName, template: `%s · ${config.productName}` },
  description: site.description,
  // Hidden from search results unless a page opts in, so a new page can't be listed by accident.
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The inline script sets the saved theme before the first paint, so there is no flash.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
        {process.env.VERCEL_ENV === "production" && <VisitCounter />}
      </body>
    </html>
  );
}
