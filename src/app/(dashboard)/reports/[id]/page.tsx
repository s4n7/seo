'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, FileDown, Database, Ban } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { LoadingCard, ErrorState, ScoreGauge } from '@/components/shared/states';
import { useApi } from '@/hooks/use-api';
import { formatDate } from '@/lib/utils';

interface ReportDetail {
  report: {
    id: string;
    type: string;
    title: string;
    created_at: string;
    data_sources: string[];
    unavailable: string[];
    period_start: string | null;
    period_end: string | null;
    payload: {
      executiveSummary: { summary: string; topActions: string[]; limitations: string[]; source: string };
      sections: { title: string; kind: string; text?: string; items?: string[]; score?: { value: number; label: string }; table?: { columns: string[]; rows: (string | number | null)[][]; note?: string } }[];
    };
  };
}

export default function ReportDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { data, error, loading, refresh } = useApi<ReportDetail>(`/api/reports/${params.id}`);

  if (loading) return <LoadingCard rows={6} title="Loading report…" />;
  if (error) return <ErrorState message={error} onRetry={refresh} />;
  if (!data) return null;

  const { report } = data;
  const payload = report.payload;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={() => router.push('/reports')}>
          <ArrowLeft className="h-4 w-4" /> All reports
        </Button>
        <h1 className="min-w-0 flex-1 truncate text-xl font-bold">{report.title}</h1>
        <Badge variant="secondary">{report.type}</Badge>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Generated {formatDate(report.created_at, true)}</span>
        {report.period_start && <Badge variant="outline">{report.period_start} → {report.period_end}</Badge>}
        <div className="ml-auto flex gap-2">
          <a href={`/api/reports/${report.id}/export?format=pdf`} className="inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium hover:bg-accent">
            <FileDown className="mr-1 h-3.5 w-3.5" /> PDF
          </a>
          <a href={`/api/reports/${report.id}/export?format=csv`} className="inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium hover:bg-accent">
            CSV
          </a>
          <a href={`/api/reports/${report.id}/export?format=json`} className="inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium hover:bg-accent">
            JSON
          </a>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Executive summary</CardTitle>
          <CardDescription>
            {payload.executiveSummary.source === 'ai' ? 'Narrative written by GLM (labeled AI output; all cited numbers are measured)' : 'Narrative generated deterministically from report data'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <p className="leading-relaxed">{payload.executiveSummary.summary}</p>
          {payload.executiveSummary.topActions.length > 0 && (
            <div>
              <h4 className="mb-1 font-semibold">Top actions</h4>
              <ol className="list-inside list-decimal space-y-1 text-muted-foreground">
                {payload.executiveSummary.topActions.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ol>
            </div>
          )}
          {payload.executiveSummary.limitations.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
              <h4 className="mb-1 font-semibold">Limitations &amp; unavailable data</h4>
              <ul className="list-inside list-disc space-y-1">
                {payload.executiveSummary.limitations.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      {payload.sections.map((section, idx) => (
        <Card key={idx}>
          <CardHeader>
            <CardTitle className="text-base">{section.title}</CardTitle>
          </CardHeader>
          <CardContent>
            {section.kind === 'score' && section.score && (
              <div className="flex justify-center py-4">
                <ScoreGauge score={section.score.value} label={section.score.label} size={130} />
              </div>
            )}
            {section.kind === 'text' && <p className="whitespace-pre-wrap text-sm leading-relaxed">{section.text}</p>}
            {section.kind === 'list' && (
              <ul className="list-inside list-disc space-y-1 text-sm">
                {(section.items ?? []).map((i, k) => (
                  <li key={k}>{i}</li>
                ))}
              </ul>
            )}
            {section.kind === 'table' && section.table && (
              <div className="overflow-x-auto thin-scrollbar">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {section.table.columns.map((c) => (
                        <TableHead key={c} className="whitespace-nowrap">{c}</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {section.table.rows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={section.table.columns.length} className="h-16 text-center text-muted-foreground">No data in this section.</TableCell>
                      </TableRow>
                    ) : (
                      section.table.rows.slice(0, 50).map((row, r) => (
                        <TableRow key={r}>
                          {row.map((cell, c) => (
                            <TableCell key={c} className="max-w-[280px] truncate text-xs" title={String(cell ?? '')}>
                              {cell === null || cell === undefined ? '—' : String(cell)}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
                {section.table.note && <p className="mt-2 text-xs text-muted-foreground">{section.table.note}</p>}
              </div>
            )}
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Provenance</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div>
            <h4 className="mb-1 flex items-center gap-1.5 font-semibold"><Database className="h-4 w-4" /> Data sources</h4>
            {report.data_sources.length > 0 ? (
              <ul className="list-inside list-disc space-y-1 text-muted-foreground">
                {report.data_sources.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">None recorded.</p>
            )}
          </div>
          <div>
            <h4 className="mb-1 flex items-center gap-1.5 font-semibold"><Ban className="h-4 w-4" /> Unavailable measurements</h4>
            {report.unavailable.length > 0 ? (
              <ul className="list-inside list-disc space-y-1 text-muted-foreground">
                {report.unavailable.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">All requested measurements were available.</p>
            )}
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Need a fresh report? Generate one from the{' '}
        <Link href="/audit" className="text-primary underline-offset-4 hover:underline">Audit</Link>,{' '}
        <Link href="/opportunities" className="text-primary underline-offset-4 hover:underline">Opportunities</Link> or{' '}
        <Link href="/monetization" className="text-primary underline-offset-4 hover:underline">Monetization</Link> pages.
      </p>
    </div>
  );
}
