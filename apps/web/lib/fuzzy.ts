const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");

/** Whether every word of `query` is somewhere in `text`, in any order. Case and accents don't matter. */
export function matches(query: string, text: string): boolean {
  const target = plain(text);
  return plain(query).split(/\s+/).every((word) => target.includes(word));
}
