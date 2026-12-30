import type { MetadataRoute } from "next";

import { siteUrl } from "@/lib/site";

/** Nothing is blocked here: a crawler has to open a page to see that it asks not to be listed. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/" },
    ...(siteUrl && { sitemap: new URL("/sitemap.xml", siteUrl).href }),
  };
}
