import type { MetadataRoute } from "next";

import { siteUrl } from "@/lib/site";

/** The pages that ask to be listed. No dates: a wrong one is worse than none. */
export default function sitemap(): MetadataRoute.Sitemap {
  return siteUrl ? [{ url: siteUrl.href }, { url: new URL("/example", siteUrl).href }] : [];
}
