import fuzzysort from "fuzzysort";

export function fuzzySearch<T extends { name: string }>(items: T[], query: string, text?: (item: T) => string): T[] {
  if (!query) return items;

  const needle = query.toLowerCase();
  const matches: { item: T; rank: number; score: number }[] = [];
  for (const item of items) {
    const name = item.name.toLowerCase();
    const match = fuzzysort.single(query, item.name);
    if (match) {
      const rank = name === needle ? 0 : name.startsWith(needle) ? 1 : 2;
      matches.push({ item, rank, score: match.score });
    } else if (text) {
      const extra = fuzzysort.single(query, text(item));
      if (extra) matches.push({ item, rank: 3, score: extra.score });
    }
  }
  return matches.sort((a, b) => a.rank - b.rank || b.score - a.score).map(match => match.item);
}
