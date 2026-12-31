/** `/repositories/0b9f…` becomes `/repositories/[id]`: only plain words of our own routes stay. */
export function pagePattern(path: string): string {
  return path.replace(/[^/]+/g, (part) => (/^[a-z-]{1,24}$/.test(part) ? part : "[id]"));
}
