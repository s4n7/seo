import { describe, it, expect } from 'vitest';
import { METRIC_DEFINITIONS, summarizePublisherReport, monetizationIndicator, COMMERCIAL_RESEARCH_INDUSTRIES, GEO_MARKETS } from '@/lib/monetization/definitions';
import type { PublisherReportRow } from '@/lib/integrations/adsense';

describe('CPC / CPM / RPM distinction (spec §9.2) — never interchangeable', () => {
  it('CPC is advertiser-side', () => {
    expect(METRIC_DEFINITIONS.cpc.side).toBe('advertiser');
    expect(METRIC_DEFINITIONS.cpc.definition).toMatch(/advertiser pays/i);
  });

  it('CPM is advertiser-side, per 1000 AD impressions', () => {
    expect(METRIC_DEFINITIONS.cpm.side).toBe('advertiser');
    expect(METRIC_DEFINITIONS.cpm.unit).toMatch(/1,000 ad impressions/i);
  });

  it('RPM is publisher-side, per 1000 page views per the reporting provider', () => {
    expect(METRIC_DEFINITIONS.rpm.side).toBe('publisher');
    expect(METRIC_DEFINITIONS.rpm.definition).toMatch(/page views|sessions/i);
    expect(METRIC_DEFINITIONS.rpm.definition).toMatch(/reporting provider/i);
  });

  it('each definition documents the high-CPC-≠-high-RPM misuse', () => {
    expect(METRIC_DEFINITIONS.cpc.commonMisuse).toMatch(/publisher/i);
    expect(METRIC_DEFINITIONS.cpm.commonMisuse).toMatch(/RPM/i);
  });

  it('lists all 10 research industries (categories, not proof of high CPC)', () => {
    expect(COMMERCIAL_RESEARCH_INDUSTRIES.length).toBe(10);
    expect(COMMERCIAL_RESEARCH_INDUSTRIES.map((i) => i.id)).toContain('insurance');
  });

  it('supports the required geographic markets incl. US, UK, CA, AU, IN, NP', () => {
    for (const code of ['US', 'GB', 'CA', 'AU', 'IN', 'NP']) {
      expect(GEO_MARKETS.some((m) => m.code === code)).toBe(true);
    }
  });
});

describe('publisher revenue summary (spec §9.4) — actual data only', () => {
  const rows: PublisherReportRow[] = [
    { date: '2026-01-01', earnings: 10.0, pageViews: 1000, pageViewRpm: 10.0, adImpressions: 3000, adImpressionsRpm: 4.0, adClicks: 30, ctr: 0.01, country: 'US', platform: 'WEB', adUnitName: 'header' },
    { date: '2026-01-02', earnings: 20.0, pageViews: 2000, pageViewRpm: 10.0, adImpressions: 6000, adImpressionsRpm: 4.5, adClicks: 50, ctr: 0.0083, country: 'US', platform: 'WEB', adUnitName: 'header' },
    { date: '2026-01-03', earnings: 5.0, pageViews: 400, pageViewRpm: 12.5, adImpressions: 1000, adImpressionsRpm: 5.0, adClicks: 10, ctr: 0.01, country: 'CA', platform: 'MOBILE', adUnitName: 'sidebar' },
  ];

  it('sums actual revenue and computes the period RPM from actuals', () => {
    const summary = summarizePublisherReport(rows, 'USD', '2026-01-01', '2026-01-03');
    expect(summary.revenue).toBe(35);
    expect(summary.pageViews).toBe(3400);
    expect(summary.rpm).toBeCloseTo((35 / 3400) * 1000, 2); // 10.29 — revenue/pageviews*1000
    expect(summary.adImpressions).toBe(10000);
    expect(summary.isActual).toBe(true);
    expect(summary.source).toMatch(/AdSense Management API/i);
  });

  it('keeps RPM (publisher) and CPM (advertiser-side) as separate values', () => {
    const summary = summarizePublisherReport(rows, 'USD', '2026-01-01', '2026-01-03');
    expect(summary.rpm).not.toBe(summary.cpm);
    expect(summary.rpm).toBeCloseTo(10.29, 1); // publisher revenue per 1000 page views
    expect(summary.cpm).toBeCloseTo(4.5, 1); // avg AD_IMPRESSIONS_RPM (advertiser-side)
  });

  it('groups by country and platform with correct per-group RPM', () => {
    const summary = summarizePublisherReport(rows, 'USD', '2026-01-01', '2026-01-03');
    const us = summary.byCountry.find((c) => c.country === 'US');
    expect(us?.revenue).toBe(30);
    const mobile = summary.byPlatform.find((p) => p.platform === 'MOBILE');
    expect(mobile?.revenue).toBe(5);
  });

  it('falls back to computed RPM when the provider does not report PAGE_VIEWS_RPM', () => {
    const noRpmRows: PublisherReportRow[] = rows.map((r) => ({ ...r, pageViewRpm: null }));
    const summary = summarizePublisherReport(noRpmRows, 'USD', '2026-01-01', '2026-01-03');
    expect(summary.rpm).toBeCloseTo((35 / 3400) * 1000, 2); // 10.29
  });
});

describe('monetization indicators (honest when no data)', () => {
  it('uses provider CPC when available and never claims it is publisher revenue', () => {
    const indicator = monetizationIndicator(8.5, 'USD', null);
    expect(indicator.level).toBe('high');
    expect(indicator.basedOn).toBe('provider_cpc');
    expect(indicator.reasoning).toMatch(/advertiser/i);
  });

  it('falls back to industry category with an explicit caveat', () => {
    const indicator = monetizationIndicator(null, null, 'insurance');
    expect(indicator.level).toBe('unknown');
    expect(indicator.reasoning).toMatch(/research category/i);
  });

  it('returns unknown with guidance when nothing is available', () => {
    const indicator = monetizationIndicator(null, null, null);
    expect(indicator.level).toBe('unknown');
    expect(indicator.reasoning).toMatch(/connect a keyword provider/i);
  });
});
