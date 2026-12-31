// Never visited: it only stands in for "this site" while a path is read.
const HERE = "http://here.invalid";

/**
 * Only allow same-site relative redirects, so ?next= can't be used as an open redirect. The value is read the way a browser reads it:
 * browsers drop tabs and line breaks, take a backslash for a slash and tidy up dots, so "/<tab>/evil.example" leads to another site.
 */
export function safeNext(value: string | null | undefined, fallback = "/dashboard"): string {
  if (!value?.startsWith("/") || !URL.canParse(value, HERE)) return fallback;
  const { origin, pathname, search, hash } = new URL(value, HERE);
  if (origin !== HERE || pathname.startsWith("//")) return fallback;
  return pathname + search + hash;
}
