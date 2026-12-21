import { withAuth, jsonError } from '@/lib/api/helpers';
import { exportReportPdf, exportReportCsv, exportReportJson, type StoredReport } from '@/lib/reporting/exporters';
import type { ReportPayload } from '@/lib/reporting/builders';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Report export (spec §12.5): ?format=pdf|csv|json.
 * PDF is generated server-side with pdfkit; CSV and JSON are plain text.
 */
export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(async ({ supabase, userId }) => {
    const { data: report, error } = await supabase.from('reports').select('*').eq('id', id).eq('user_id', userId).maybeSingle();
    if (error || !report) return jsonError('Report not found', 404);

    const format = new URL(request.url).searchParams.get('format') ?? 'json';
    const stored: StoredReport = {
      id: report.id,
      type: report.type,
      title: report.title,
      payload: report.payload as unknown as ReportPayload,
      created_at: report.created_at,
      data_sources: report.data_sources,
      unavailable: report.unavailable,
      period_start: report.period_start,
      period_end: report.period_end,
    };

    const safeName = report.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

    if (format === 'pdf') {
      try {
        const pdf = await exportReportPdf(stored);
        return new Response(new Uint8Array(pdf), {
          headers: {
            'content-type': 'application/pdf',
            'content-disposition': `attachment; filename="${safeName || 'report'}.pdf"`,
          },
        });
      } catch (e) {
        console.error('PDF export failed:', e instanceof Error ? e.message : e);
        return jsonError('PDF export failed. Try the JSON or CSV export.', 500);
      }
    }

    if (format === 'csv') {
      const csv = exportReportCsv(stored);
      return new Response(csv, {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="${safeName || 'report'}.csv"`,
        },
      });
    }

    if (format === 'json') {
      const json = exportReportJson(stored);
      return new Response(json, {
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'content-disposition': `attachment; filename="${safeName || 'report'}.json"`,
        },
      });
    }

    return jsonError('Unsupported format. Use pdf, csv or json.', 422);
  })(request);
}
