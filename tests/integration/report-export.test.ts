import { describe, it, expect } from 'vitest';
import { exportReportPdf, exportReportCsv, exportReportJson } from '@/lib/reporting/exporters';
import type { ReportPayload } from '@/lib/reporting/builders';

const payload: ReportPayload = {
  meta: {
    type: 'audit',
    title: 'SEO Audit Report — example.com',
    generatedAt: '2026-12-21T10:00:00.000Z',
    period: { start: '2026-12-01', end: '2026-12-21' },
    project: { id: 'p1', name: 'Example', url: 'https://example.com' },
    dataSources: ['Rules engine (secure crawl + HTML analysis)', 'GLM AI content analysis (labeled)'],
    unavailable: ['Core Web Vitals — GOOGLE_PAGESPEED_API_KEY not set'],
  },
  executiveSummary: {
    summary: 'The audit analyzed 12 pages and produced an internal SEO score of 68/100. Two critical issues were detected. This is a diagnostic, not a Google ranking metric.',
    topActions: ['Fix the missing meta descriptions on 5 pages', 'Resolve the redirect chain on /pricing'],
    limitations: ['Core Web Vitals unavailable'],
    source: 'deterministic',
  },
  sections: [
    { title: 'Overall SEO Score', kind: 'score', score: { value: 68, label: 'Internal diagnostic (0–100)' } },
    { title: 'Scoring Methodology', kind: 'text', text: 'Weighted: technical 25, on-page 25, content 25, linking 10, performance 10, structured data 5. Unmeasured categories are renormalized.' },
    {
      title: 'Technical SEO Findings',
      kind: 'table',
      table: {
        columns: ['Severity', 'Issue', 'Recommendation'],
        rows: [
          ['critical', 'HTTP 404 on /old-page', 'Fix the server response'],
          ['high', 'Missing canonical', 'Add a self-referencing canonical'],
          ['medium', 'Duplicate title', 'Rewrite the title'],
        ],
        note: 'Detected by the deterministic rules engine.',
      },
    },
    { title: 'Top Issues', kind: 'list', items: ['Missing meta descriptions (5)', 'Broken internal links (3)'] },
  ],
};

const stored = {
  id: '00000000-0000-0000-0000-000000000001',
  type: 'audit',
  title: 'SEO Audit Report — example.com',
  payload,
  created_at: '2026-12-21T10:00:00.000Z',
  data_sources: payload.meta.dataSources,
  unavailable: payload.meta.unavailable,
  period_start: '2026-12-01',
  period_end: '2026-12-21',
};

describe('report export (spec §12.5)', () => {
  it('generates a valid PDF with content', async () => {
    const pdf = await exportReportPdf(stored);
    expect(pdf.length).toBeGreaterThan(1000);
    expect(pdf.subarray(0, 5).toString('ascii')).toBe('%PDF-'); // real PDF magic bytes
    expect(pdf.subarray(pdf.length - 6).toString('ascii')).toMatch(/%%EOF/); // well-terminated
  });

  it('CSV includes metadata, summary, sources and all table rows', () => {
    const csv = exportReportCsv(stored);
    const lines = csv.split('\n');
    expect(lines[0]).toContain('report_type,audit');
    // Summary contains commas => quoted cell; check the escaped form.
    expect(csv).toContain('executive_summary,');
    expect(csv).toContain('"The audit analyzed 12 pages');
    expect(csv).toContain('# Technical SEO Findings');
    expect(csv).toContain('Severity,Issue,Recommendation');
    expect(csv).toContain('critical,HTTP 404 on /old-page');
    expect(csv).toContain('data_source_1,Rules engine (secure crawl + HTML analysis)');
    expect(csv).toContain('unavailable_1,Core Web Vitals');
    expect(csv).toContain('68');
  });

  it('CSV escapes quotes and commas correctly', () => {
    const csv = exportReportCsv(stored);
    // A cell containing a comma must be quoted:
    expect(csv).toMatch(/"[^"]*,[^"]*"/);
  });

  it('JSON export round-trips the full payload', () => {
    const json = exportReportJson(stored);
    const parsed = JSON.parse(json);
    expect(parsed.id).toBe(stored.id);
    expect(parsed.type).toBe('audit');
    expect(parsed.payload.executiveSummary.summary).toContain('12 pages');
    expect(parsed.payload.sections.length).toBe(4);
    expect(parsed.period.start).toBe('2026-12-01');
    expect(parsed.unavailable).toContain('Core Web Vitals — GOOGLE_PAGESPEED_API_KEY not set');
  });
});
