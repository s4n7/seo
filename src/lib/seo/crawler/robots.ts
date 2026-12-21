/**
 * Minimal robots.txt parser (Google-style semantics).
 * Supports User-agent groups, Allow/Disallow with * and $ wildcards,
 * Sitemap directives, and Crawl-delay (informational).
 */

export interface RobotsRule {
  allow: boolean;
  path: string;
  length: number;
}

export interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
  crawlDelay: number | null;
}

export interface RobotsInfo {
  sitemaps: string[];
  groups: RobotsGroup[];
  fetchedAt: string;
  available: boolean;
}

export function parseRobots(txt: string): Omit<RobotsInfo, 'fetchedAt' | 'available'> {
  const sitemaps: string[] = [];
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;

  for (const rawLine of txt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const directive = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (directive === 'sitemap') {
      if (/^https?:\/\//i.test(value)) sitemaps.push(value);
      continue;
    }
    if (directive === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], crawlDelay: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    if (!current) continue;
    lastWasAgent = false;
    if (directive === 'disallow' || directive === 'allow') {
      if (value === '') {
        // "Disallow:" with empty value = allow everything
        if (directive === 'disallow') current.rules.push({ allow: true, path: '/', length: 1 });
        continue;
      }
      current.rules.push({
        allow: directive === 'allow',
        path: value,
        length: value.length,
      });
    } else if (directive === 'crawl-delay') {
      const d = Number(value);
      if (Number.isFinite(d)) current.crawlDelay = Math.min(30, Math.max(0, d));
    }
  }

  return { sitemaps, groups };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Converts a robots.txt path pattern (* and $) to a RegExp. */
function patternToRegExp(path: string): RegExp {
  let source = escapeRegExp(path);
  source = source.replace(/\\\*/g, '.*');
  if (source.endsWith('\\$')) source = `${source.slice(0, -2)}$`;
  return new RegExp(`^${source}`);
}

function ruleMatches(rule: RobotsRule, pathname: string): boolean {
  return patternToRegExp(rule.path).test(pathname);
}

function groupApplies(group: RobotsGroup, userAgent: string): boolean {
  const ua = userAgent.toLowerCase();
  return group.agents.some((a) => a === '*' || ua === a || ua.startsWith(a) || a.startsWith(ua));
}

/**
 * Groups that apply to a user agent. Google semantics: when a specific
 * (non-*) group matches, ONLY that group's rules apply; '*' is the fallback.
 */
function applicableGroups(robots: RobotsInfo, userAgent: string): RobotsGroup[] {
  const ua = userAgent.toLowerCase();
  const specific = robots.groups.filter((g) =>
    g.agents.some((a) => a !== '*' && (ua === a || ua.startsWith(a)))
  );
  if (specific.length > 0) return specific;
  return robots.groups.filter((g) => g.agents.includes('*'));
}

/**
 * Whether the URL is allowed for the given user agent.
 * Longest matching rule wins; ties favor Allow.
 */
export function isAllowed(robots: RobotsInfo | null, url: string, userAgent = 'SEO-Intelligence-Platform'): boolean {
  if (!robots || !robots.available) return true;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const pathname = parsed.pathname || '/';

  for (const group of applicableGroups(robots, userAgent)) {
    let best: RobotsRule | null = null;
    for (const rule of group.rules) {
      if (!ruleMatches(rule, pathname)) continue;
      if (!best || rule.length > best.length || (rule.length === best.length && rule.allow)) best = rule;
    }
    if (best) return best.allow;
    return true; // group matched but no rules match the path => allowed
  }
  return true;
}

export function crawlDelayFor(robots: RobotsInfo | null, userAgent = 'SEO-Intelligence-Platform'): number | null {
  if (!robots) return null;
  for (const group of applicableGroups(robots, userAgent)) {
    if (group.crawlDelay !== null) return group.crawlDelay;
  }
  return null;
}
