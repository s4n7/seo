import type { CoreWebVital, PagePerformance } from '@/types/domain';

/**
 * Google PageSpeed Insights adapter (spec §6.2, §18).
 * API key: GOOGLE_PAGESPEED_API_KEY (https://developers.google.com/speed/docs/insights/v5/get-started).
 * Distinguishes CrUX field data (real users) from Lighthouse lab data.
 */

const PSI_ENDPOINT = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';

interface PsiMetric {
  percentile?: number;
  category?: string;
  distributions?: { proportion?: number; min?: number; max?: number }[];
}

interface PsiResponse {
  loadingExperience?: {
    overall_category?: string;
    metrics?: Record<string, PsiMetric>;
  };
  lighthouseResult?: {
    categories?: { performance?: { score?: number | null } };
    audits?: Record<string, { numericValue?: number; score?: number | null; displayValue?: string }>;
  };
}

function vital(
  name: string,
  value: number | null,
  unit: string,
  thresholds: [number, number],
  dataKind: 'field' | 'lab' | 'unavailable'
): CoreWebVital {
  let score: CoreWebVital['score'] = 'unavailable';
  if (value !== null) {
    // thresholds: [goodBelow, poorAbove] — lower is better for all these metrics
    if (value <= thresholds[0]) score = 'good';
    else if (value <= thresholds[1]) score = 'needs-improvement';
    else score = 'poor';
  }
  return { name, value, unit, score, dataKind };
}

export function isPageSpeedConfigured(): boolean {
  return Boolean(process.env.GOOGLE_PAGESPEED_API_KEY);
}

export async function runPageSpeed(url: string, strategy: 'mobile' | 'desktop' = 'mobile'): Promise<PagePerformance> {
  const unavailable = (): PagePerformance => ({
    psiAvailable: false,
    fieldDataAvailable: false,
    lcp: vital('LCP', null, 's', [2.5, 4.0], 'unavailable'),
    inp: vital('INP', null, 'ms', [200, 500], 'unavailable'),
    cls: vital('CLS', null, '', [0.1, 0.25], 'unavailable'),
    fcp: vital('FCP', null, 's', [1.8, 3.0], 'unavailable'),
    speedIndex: vital('Speed Index', null, 's', [3.4, 5.8], 'unavailable'),
    totalBlockingTime: vital('TBT', null, 'ms', [200, 600], 'unavailable'),
    performanceScore: null,
    source: null,
  });

  const key = process.env.GOOGLE_PAGESPEED_API_KEY;
  if (!key) return unavailable();

  try {
    const requestUrl = `${PSI_ENDPOINT}?url=${encodeURIComponent(url)}&strategy=${strategy}&category=performance&key=${key}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    const res = await fetch(requestUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      console.error(`PageSpeed API error ${res.status} for ${url}`);
      return unavailable();
    }
    const data = (await res.json()) as PsiResponse;

    const field = data.loadingExperience?.metrics ?? {};
    const lab = data.lighthouseResult?.audits ?? {};

    const fieldMs = (key: string): number | null => {
      const m = field[key];
      return typeof m?.percentile === 'number' ? m.percentile : null;
    };
    const labMs = (key: string): number | null => {
      const a = lab[key];
      return typeof a?.numericValue === 'number' ? a.numericValue : null;
    };
    const toSeconds = (ms: number | null): number | null => (ms === null ? null : Math.round(ms / 10) / 10);
    const round = (ms: number | null): number | null => (ms === null ? null : Math.round(ms));

    // Prefer field data (real users); fall back to lab for diagnostics.
    const lcp = fieldMs('LARGEST_CONTENTFUL_PAINT_MS') ?? labMs('largest-contentful-paint');
    const inp = fieldMs('INTERACTION_TO_NEXT_PAINT_MS') ?? labMs('interactive') === null ? fieldMs('INTERACTION_TO_NEXT_PAINT_MS') : null;
    const clsField = fieldMs('CUMULATIVE_LAYOUT_SHIFT_SCORE');
    const clsLab = labMs('cumulative-layout-shift');
    const fcp = fieldMs('FIRST_CONTENTFUL_PAINT_MS') ?? labMs('first-contentful-paint');
    const si = labMs('speed-index');
    const tbt = labMs('total-blocking-time'); // TBT is a lab-only diagnostic

    return {
      psiAvailable: true,
      fieldDataAvailable: Object.keys(field).length > 0,
      lcp: vital('LCP', toSeconds(lcp), 's', [2.5, 4.0], lcp !== null ? (fieldMs('LARGEST_CONTENTFUL_PAINT_MS') !== null ? 'field' : 'lab') : 'unavailable'),
      inp: vital('INP', round(inp), 'ms', [200, 500], inp !== null ? 'field' : 'unavailable'),
      cls: vital('CLS', clsField !== null ? Math.round(clsField / 100) / 100 : clsLab !== null ? Math.round(clsLab * 100) / 100 : null, '', [0.1, 0.25], clsField !== null ? 'field' : clsLab !== null ? 'lab' : 'unavailable'),
      fcp: vital('FCP', toSeconds(fcp), 's', [1.8, 3.0], fcp !== null ? (fieldMs('FIRST_CONTENTFUL_PAINT_MS') !== null ? 'field' : 'lab') : 'unavailable'),
      speedIndex: vital('Speed Index', toSeconds(si), 's', [3.4, 5.8], si !== null ? 'lab' : 'unavailable'),
      totalBlockingTime: vital('TBT (diagnostic)', round(tbt), 'ms', [200, 600], tbt !== null ? 'lab' : 'unavailable'),
      performanceScore:
        data.lighthouseResult?.categories?.performance?.score != null
          ? Math.round((data.lighthouseResult.categories.performance.score ?? 0) * 100)
          : null,
      source: 'Google PageSpeed Insights API (CrUX field data + Lighthouse lab data)',
    };
  } catch (e) {
    console.error(`PageSpeed lookup failed for ${url}:`, e instanceof Error ? e.message : e);
    return unavailable();
  }
}

export async function testPageSpeedConnection(): Promise<{ ok: boolean; message: string }> {
  if (!isPageSpeedConfigured()) {
    return { ok: false, message: 'GOOGLE_PAGESPEED_API_KEY is not set. Core Web Vitals data will be marked unavailable.' };
  }
  try {
    const perf = await runPageSpeed('https://example.com', 'mobile');
    if (perf.psiAvailable) return { ok: true, message: 'PageSpeed Insights API reachable.' };
    return { ok: false, message: 'PageSpeed API key rejected or API unreachable.' };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Unknown error' };
  }
}
