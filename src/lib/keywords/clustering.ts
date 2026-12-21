/**
 * Deterministic keyword clustering by token overlap (spec §11).
 * Used as a fallback when GLM clustering is unavailable, and validated
 * against AI clusters in tests.
 */

export interface KeywordCluster {
  name: string;
  keywords: string[];
}

function tokens(keyword: string): Set<string> {
  const stop = new Set(['a', 'an', 'the', 'for', 'to', 'of', 'in', 'on', 'and', 'or', 'is', 'are', 'with', 'your', 'you', 'best', 'how', 'what']);
  return new Set(
    keyword
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 1 && !stop.has(t))
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Greedy agglomerative clustering: a keyword joins the first cluster whose
 * representative overlap (mean Jaccard) is >= threshold.
 */
export function clusterKeywords(keywords: string[], threshold = 0.34): KeywordCluster[] {
  const clusters: { tokens: Set<string>; members: string[] }[] = [];
  for (const kw of keywords) {
    const t = tokens(kw);
    let best: (typeof clusters)[number] | null = null;
    let bestScore = 0;
    for (const cluster of clusters) {
      let sum = 0;
      for (const m of cluster.tokens) if (t.has(m)) sum++;
      const score = sum / Math.max(1, cluster.tokens.size + t.size - sum);
      if (score > bestScore) {
        bestScore = score;
        best = cluster;
      }
    }
    if (best && bestScore >= threshold) {
      best.members.push(kw);
      for (const token of t) best.tokens.add(token);
    } else {
      clusters.push({ tokens: new Set(t), members: [kw] });
    }
  }

  return clusters
    .map((c) => {
      // Cluster name = most frequent meaningful token.
      const freq = new Map<string, number>();
      for (const kw of c.members) {
        for (const t of tokens(kw)) freq.set(t, (freq.get(t) ?? 0) + 1);
      }
      const name = Array.from(freq.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'cluster';
      const label = c.members.length > 1 ? `${name} (${c.members.length} keywords)` : c.members[0];
      return { name: label, keywords: [...c.members] };
    })
    .sort((a, b) => b.keywords.length - a.keywords.length);
}
