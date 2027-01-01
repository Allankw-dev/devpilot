import Link from "next/link";

import { BrandMark } from "@/components/brand-mark";
import { StatusBox } from "@/components/system-status";
import { config } from "@/lib/config";
import { privacy } from "@/lib/privacy";

const QUIET = "rounded-md px-3 py-1.5 text-muted-foreground hover:text-foreground";

/** The top of every page people see without signing in. It stands on ink. */
export function SiteHeader() {
  return (
    <header className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
      <Link href="/" className="flex items-center gap-2.5">
        <BrandMark className="h-8 w-8" />
        <span className="whitespace-nowrap text-sm font-semibold max-[23rem]:sr-only">{config.productName}</span>
      </Link>
      <nav aria-label="Site" className="flex items-center gap-1 text-sm">
        <Link href="/example" className={QUIET}>
          Example
        </Link>
        <a href={config.docsUrl} className={`hidden sm:block ${QUIET}`}>
          Docs
        </a>
        <a href={config.repoUrl} className={`hidden sm:block ${QUIET}`}>
          GitHub
        </a>
        <Link href="/login" className="whitespace-nowrap rounded-md bg-primary px-3.5 py-1.5 font-medium text-primary-foreground hover:bg-primary/90">
          Sign in
        </Link>
      </nav>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mx-auto max-w-6xl px-6 py-12">
      <div className="flex flex-wrap items-start justify-between gap-8">
        <div className="space-y-2 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">{config.productName}</p>
          <p>Open source under the Apache License 2.0.</p>
          <p className="flex gap-4">
            <a className="hover:text-foreground" href={config.docsUrl}>
              Docs
            </a>
            <a className="hover:text-foreground" href={config.repoUrl}>
              GitHub
            </a>
            <a className="hover:text-foreground" href={`${config.repoUrl}/blob/main/SECURITY.md`}>
              Security
            </a>
            {privacy && (
              <Link className="hover:text-foreground" href="/privacy">
                Privacy
              </Link>
            )}
          </p>
        </div>
        <StatusBox />
      </div>
    </footer>
  );
}
