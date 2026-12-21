import type { PublisherReportRow } from '@/lib/integrations/adsense';

/**
 * CPC / CPM / RPM distinction module (spec §9.2) — the core correctness rule
 * of the monetization engine. These metrics are NEVER interchangeable:
 *
 *  - CPC  (cost per click): what an ADVERTISER pays per click (Google Ads side).
 *  - CPM  (cost per mille): what an ADVERTISER pays per 1000 AD impressions.
 *  - RPM  (revenue per mille): what a PUBLISHER earns per 1000 page views
 *         (or sessions), according to the reporting provider's definition.
 *
 * High CPC does NOT imply high publisher RPM.
 */

export type MetricType = 'cpc' | 'cpm' | 'rpm';

export interface MetricDefinition {
  type: MetricType;
  name: string;
  side: 'advertiser' | 'publisher';
  unit: string;
  definition: string;
  commonMisuse: string;
}

export const METRIC_DEFINITIONS: Record<MetricType, MetricDefinition> = {
  cpc: {
    type: 'cpc',
    name: 'CPC — Cost Per Click',
    side: 'advertiser',
    unit: 'currency per click',
    definition: 'The amount an advertiser pays the ad platform each time a user clicks their ad. Google Ads Keyword Planner CPC is an advertiser-side estimate, often for top-of-page bids.',
    commonMisuse: 'Treating CPC as publisher earnings. A $40 CPC never means the publisher receives $40 per click. Revenue per click varies by revenue share, ad placement, and Smart Pricing effects.',
  },
  cpm: {
    type: 'cpm',
    name: 'CPM — Cost Per Mille (advertiser)',
    side: 'advertiser',
    unit: 'currency per 1,000 ad impressions',
    definition: 'What an advertiser pays for one thousand impressions of their ad. This is an advertising-side metric measured on AD impressions, not page views.',
    commonMisuse: 'Equating CPM with publisher RPM: one page view can serve multiple ad impressions, and the publisher receives a share of the advertiser spend, not the full CPM.',
  },
  rpm: {
    type: 'rpm',
    name: 'RPM — Revenue Per Mille (publisher)',
    side: 'publisher',
    unit: 'currency per 1,000 page views (per the reporting provider)',
    definition: 'Publisher revenue divided by page views, times 1000, as reported by the authorized reporting provider (e.g., AdSense PAGE_VIEWS_RPM). It nets out the platform revenue share and the actual fill/click pattern.',
    commonMisuse: 'Predicting RPM from keyword CPC. RPM depends on real traffic, ad layout, geography mix, and seasonality. It can only come from authorized reporting.',
  },
};

/** Industry research categories (spec §9.1) — categories, NOT proof of high CPC. */
export const COMMERCIAL_RESEARCH_INDUSTRIES = [
  { id: 'finance', label: 'Finance', seeds: ['personal finance software', 'credit monitoring service', 'business loans', 'retirement planning', 'high yield savings account'] },
  { id: 'insurance', label: 'Insurance', seeds: ['car insurance quotes', 'life insurance companies', 'health insurance plans', 'home insurance cost', 'travel insurance comparison'] },
  { id: 'legal', label: 'Legal services', seeds: ['personal injury lawyer', 'estate planning attorney', 'immigration lawyer cost', 'business attorney', 'divorce lawyer fees'] },
  { id: 'saas', label: 'SaaS', seeds: ['crm software', 'project management tools', 'email marketing software', 'accounting software', 'help desk software'] },
  { id: 'software', label: 'Software', seeds: ['antivirus software', 'vpn services', 'photo editing software', 'video editing tools', 'backup software'] },
  { id: 'real-estate', label: 'Real estate', seeds: ['homes for sale', 'mortgage rates', 'property management companies', 'real estate agent fees', 'home inspection cost'] },
  { id: 'education', label: 'Education', seeds: ['online degrees', 'bootcamp vs degree', 'language learning apps', 'certification courses', 'tutoring services'] },
  { id: 'b2b', label: 'B2B services', seeds: ['managed it services', 'payroll providers', 'business insurance', 'logistics companies', 'staffing agencies'] },
  { id: 'technology', label: 'Technology', seeds: ['cloud hosting providers', 'cybersecurity services', 'business phone systems', 'voip for business', 'managed security services'] },
  { id: 'professional', label: 'Professional services', seeds: ['accounting firms', 'marketing agencies', 'business consulting', 'translation services', 'web design services'] },
] as const;

export const INDUSTRY_DISCLAIMER =
  'These industries are research categories with historically strong advertiser demand — they are not automatic proof of high CPC for any specific keyword. Actual CPC comes only from the connected data provider.';

/** Supported comparison markets (spec §9.5). */
export const GEO_MARKETS = [
  { code: 'US', label: 'United States' },
  { code: 'GB', label: 'United Kingdom' },
  { code: 'CA', label: 'Canada' },
  { code: 'AU', label: 'Australia' },
  { code: 'IN', label: 'India' },
  { code: 'NP', label: 'Nepal' },
  { code: 'DE', label: 'Germany' },
  { code: 'FR', label: 'France' },
] as const;

/* ------------------------------------------------------------------ */
/* Publisher revenue analysis (spec §9.4) — ACTUAL data only          */
/* ------------------------------------------------------------------ */

export interface PublisherSummary {
  periodStart: string;
  periodEnd: string;
  currency: string | null;
  revenue: number | null;
  pageViews: number | null;
  adImpressions: number | null;
  adClicks: number | null;
  rpm: number | null; // provider-reported (preferred) or computed = revenue / pageViews * 1000
  cpm: number | null; // advertiser-side as reported by provider (AD_IMPRESSIONS_RPM)
  ctr: number | null;
  source: string;
  isActual: true;
  byCountry: { country: string | null; revenue: number | null; pageViews: number | null; rpm: number | null }[];
  byPlatform: { platform: string | null; revenue: number | null; pageViews: number | null; rpm: number | null }[];
  daily: { date: string; revenue: number | null; pageViews: number | null; rpm: number | null }[];
}

export function summarizePublisherReport(rows: PublisherReportRow[], currency: string | null, periodStart: string, periodEnd: string): PublisherSummary {
  const sum = (sel: (r: PublisherReportRow) => number | null): number | null => {
    let total = 0;
    let any = false;
    for (const r of rows) {
      const v = sel(r);
      if (v !== null) {
        total += v;
        any = true;
      }
    }
    return any ? Math.round(total * 100) / 100 : null;
  };

  const revenue = sum((r) => r.earnings);
  const pageViews = sum((r) => r.pageViews);
  const adImpressions = sum((r) => r.adImpressions);
  const adClicks = sum((r) => r.adClicks);

  // RPM (publisher, per 1,000 page views): computed from actual revenue and
  // page views when both exist; provider-reported PAGE_VIEWS_RPM average as
  // the fallback. These are ACTUAL authorized-reporting values.
  const providerRpm = rows.length > 0 && rows.every((r) => r.pageViewRpm !== null)
    ? Math.round((sum((r) => r.pageViewRpm) ?? 0) / rows.length * 100) / 100
    : null;
  const computedRpm = revenue !== null && pageViews !== null && pageViews > 0 ? Math.round((revenue / pageViews) * 1000 * 100) / 100 : null;

  const groupBy = (key: (r: PublisherReportRow) => string | null) => {
    const map = new Map<string, { revenue: number; pageViews: number; providerRpm: number[] }>();
    for (const r of rows) {
      const k = key(r) ?? 'unknown';
      const agg = map.get(k) ?? { revenue: 0, pageViews: 0, providerRpm: [] };
      if (r.earnings !== null) agg.revenue += r.earnings;
      if (r.pageViews !== null) agg.pageViews += r.pageViews;
      if (r.pageViewRpm !== null) agg.providerRpm.push(r.pageViewRpm);
      map.set(k, agg);
    }
    return Array.from(map.entries()).map(([k, agg]) => ({
      key: k,
      revenue: Math.round(agg.revenue * 100) / 100,
      pageViews: agg.pageViews,
      rpm: agg.providerRpm.length > 0 ? Math.round((agg.providerRpm.reduce((a, b) => a + b, 0) / agg.providerRpm.length) * 100) / 100 : agg.pageViews > 0 ? Math.round((agg.revenue / agg.pageViews) * 1000 * 100) / 100 : null,
    }));
  };

  return {
    periodStart,
    periodEnd,
    currency,
    revenue,
    pageViews,
    adImpressions,
    adClicks,
    rpm: computedRpm ?? providerRpm,
    cpm: rows.length > 0 ? Math.round((sum((r) => r.adImpressionsRpm) ?? 0) / rows.length * 100) / 100 : null,
    ctr: rows.length > 0 ? Math.round(((sum((r) => r.ctr) ?? 0) / rows.length) * 100) / 100 : null,
    source: 'Google AdSense Management API (authorized publisher reporting — actual revenue)',
    isActual: true,
    byCountry: groupBy((r) => r.country).map((g) => ({ country: g.key, revenue: g.revenue, pageViews: g.pageViews, rpm: g.rpm })),
    byPlatform: groupBy((r) => r.platform).map((g) => ({ platform: g.key, revenue: g.revenue, pageViews: g.pageViews, rpm: g.rpm })),
    daily: rows
      .filter((r) => r.date)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 90)
      .map((r) => ({ date: r.date, revenue: r.earnings, pageViews: r.pageViews, rpm: r.pageViewRpm })),
  };
}

/** Honest monetization potential indicator when NO actual reporting is connected. */
export interface MonetizationIndicator {
  level: 'high' | 'medium' | 'low' | 'unknown';
  reasoning: string;
  basedOn: 'provider_cpc' | 'industry_category' | 'none';
}

export function monetizationIndicator(cpc: number | null, currency: string | null, industry: string | null): MonetizationIndicator {
  if (cpc !== null) {
    const scale: Record<string, number> = { USD: 1, EUR: 1.05, GBP: 1.25, CAD: 0.73, AUD: 0.66, INR: 0.012, NPR: 0.0075 };
    const usd = cpc * (scale[currency ?? 'USD'] ?? 1);
    if (usd >= 5) return { level: 'high', reasoning: `Advertiser CPC of ~${usd.toFixed(2)} USD-equivalent indicates strong advertiser demand for this topic. Publisher RPM typically reflects only a fraction of advertiser spend and depends on your actual traffic, layout and geography mix.`, basedOn: 'provider_cpc' };
    if (usd >= 1) return { level: 'medium', reasoning: `Advertiser CPC of ~${usd.toFixed(2)} USD-equivalent indicates moderate advertiser demand. Actual publisher revenue requires authorized reporting data.`, basedOn: 'provider_cpc' };
    return { level: 'low', reasoning: `Advertiser CPC of ~${usd.toFixed(2)} USD-equivalent suggests limited advertiser spend on this exact keyword.`, basedOn: 'provider_cpc' };
  }
  if (industry) {
    return {
      level: 'unknown',
      reasoning: `No provider CPC available. "${industry}" is a research category with historically strong advertiser demand, but the actual CPC for any specific keyword can only be verified with a connected data provider (Keyword Planner or keyword provider).`,
      basedOn: 'industry_category',
    };
  }
  return { level: 'unknown', reasoning: 'No provider data and no industry context available. Connect a keyword provider or Google Ads to assess monetization potential with real data.', basedOn: 'none' };
}
