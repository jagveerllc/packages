/** Lower case, without accents, so "resume" finds "Résumé". */
export function normalize(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * How well `text` matches `query`: null when a word of the query is missing, else 0 (the text starts with the query),
 * 1 (a word of the text starts with the query's first word) or 2 (the words are only inside). An empty query matches
 * everything at 0.
 */
export function matchRank(text: string, query: string): number | null {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const hay = normalize(text);
  if (!words.every((word) => hay.includes(word))) return null;
  if (hay.startsWith(words.join(' '))) return 0;
  return hay.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(words[0])) ? 1 : 2;
}

/** The entries that match, best first, keeping their order within a rank. */
export function rankBy<T>(entries: readonly T[], text: (entry: T) => string, query: string): T[] {
  return entries
    .map((entry, order) => ({ entry, order, rank: matchRank(text(entry), query) }))
    .filter((ranked): ranked is { entry: T; order: number; rank: number } => ranked.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map((ranked) => ranked.entry);
}
