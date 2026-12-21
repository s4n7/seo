/** Shared keyword text utilities. */

export function countKeywordOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let idx = haystack.indexOf(needle);
  while (idx !== -1) {
    count++;
    idx = haystack.indexOf(needle, idx + needle.length);
  }
  return count;
}

export function keywordDensity(occurrences: number, wordCount: number): number {
  if (wordCount <= 0) return 0;
  return Math.round((occurrences / wordCount) * 10000) / 100;
}

/** Token overlap between a keyword and text (0-100 relevance heuristic). */
export function tokenRelevance(keyword: string, text: string): number {
  const kwTokens = new Set(keyword.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2));
  const textTokens = new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2));
  if (kwTokens.size === 0) return 0;
  let hits = 0;
  for (const t of kwTokens) if (textTokens.has(t)) hits++;
  return Math.round((hits / kwTokens.size) * 100);
}
