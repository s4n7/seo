'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { FileBarChart, FileDown, GitCompareArrows, FilePlus2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DataTable } from '@/components/shared/data-table';
import { LoadingCard, ErrorState, EmptyState, DataNotice } from '@/components/shared/states';
import { useApi, apiCall } from '@/hooks/use-api';
import { useToast } from '@/components/ui/toast';
import { formatDate } from '@/lib/utils';

interface ReportRow {
  id: string;
  type: string;
  title: string;
  source_type: string | null;
  source_id: string | null;
  data_sources: string[];
  unavailable: string[];
  period_start: string | null;
  period_end: string | null;
  created_at: string;
}

export default function ReportsPage() {
  const router = useRouter();
  const { toast } = useToast();
  const reports = useApi<{ reports: ReportRow[] }>('/api/reports');
  const audits = useApi<{ audits: { id: string; target: string; created_at: string }[] }>('/api/audits');
  const [compareA, setCompareA] = React.useState('');
  const [compareB, setCompareB] = React.useState('');
  const [comparison, setComparison] = React.useState<{
    scoreDelta: number | null;
    issueDelta: Record<string, number>;
    categoryDelta: Record<string, number>;
  } | null>(null);
  const [busy, setBusy] = React.useState(false);

  const compare = async () => {
    if (!compareA || !compareB || compareA === compareB) {
      toast({ title: 'Select two different audits', variant: 'warning' });
      return;
    }
    setBusy(true);
    const res = await apiCall<{ comparison: typeof comparison }>('/api/reports/compare', 'POST', { auditIdA: compareA, auditIdB: compareB });
    setBusy(false);
    if (!res.ok) {
      toast({ title: 'Comparison failed', description: res.error, variant: 'error' });
      return;
    }
    setComparison(res.data?.comparison ?? null);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">SEO Reports</h1>
        <p className="text-sm text-muted-foreground">Audit, opportunity, monetization and article reports with full data-source provenance. Export as PDF, CSV or JSON.</p>
      </div>

      <DataNotice>
        Every report records its data sources, generation date and unavailable measurements. Reports are stored in your project history and
        can be compared over time.
      </DataNotice>

      {reports.error && <ErrorState message={reports.error} onRetry={reports.refresh} />}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Report history</CardTitle>
          <CardDescription>
            Generate reports from each module: audits (Audit page → export), opportunities, monetization and articles. Tip: use the export buttons on module pages to create fresh reports.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {reports.loading ? (
            <LoadingCard rows={4} />
          ) : (reports.data?.reports ?? []).length === 0 ? (
            <EmptyState
              title="No reports yet"
              description="Run an audit or opportunity analysis and export a report from the module pages — it will appear here."
              icon={FileBarChart}
              action={
                <Button size="sm" onClick={() => router.push('/audit')}>
                  <FilePlus2 className="h-4 w-4" /> Run your first audit
                </Button>
              }
            />
          ) : (
            <DataTable
              data={reports.data?.reports ?? []}
              rowKey={(r) => r.id}
              searchKeys={(r) => `${r.title} ${r.type}`}
              searchPlaceholder="Search reports…"
              onRowClick={(r) => router.push(`/reports/${r.id}`)}
              columns={[
                { key: 'type', header: 'Type', render: (r) => <Badge variant="secondary">{r.type}</Badge> },
                { key: 'title', header: 'Title', render: (r) => <span className="font-medium">{r.title}</span> },
                { key: 'sources', header: 'Data sources', render: (r) => <span className="text-xs text-muted-foreground">{(r.data_sources ?? []).join(' · ') || '—'}</span> },
                { key: 'created', header: 'Generated', render: (r) => formatDate(r.created_at), sortable: true, sortValue: (r) => r.created_at },
                {
                  key: 'export', header: 'Export', render: (r) => (
                    <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                      <a href={`/api/reports/${r.id}/export?format=pdf`} className="inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium hover:bg-accent">
                        <FileDown className="mr-1 h-3.5 w-3.5" /> PDF
                      </a>
                      <a href={`/api/reports/${r.id}/export?format=csv`} className="inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium hover:bg-accent">
                        CSV
                      </a>
                      <a href={`/api/reports/${r.id}/export?format=json`} className="inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium hover:bg-accent">
                        JSON
                      </a>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Compare audits historically</CardTitle>
          <CardDescription>Score and issue deltas between two audit runs</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-64 space-y-1.5">
              <Select value={compareA} onValueChange={setCompareA}>
                <SelectTrigger>
                  <SelectValue placeholder="First audit" />
                </SelectTrigger>
                <SelectContent>
                  {(audits.data?.audits ?? []).map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.target.slice(0, 40)} · {formatDate(a.created_at)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="w-64 space-y-1.5">
              <Select value={compareB} onValueChange={setCompareB}>
                <SelectTrigger>
                  <SelectValue placeholder="Second audit" />
                </SelectTrigger>
                <SelectContent>
                  {(audits.data?.audits ?? []).map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.target.slice(0, 40)} · {formatDate(a.created_at)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button onClick={compare} loading={busy}>
              <GitCompareArrows className="h-4 w-4" /> Compare
            </Button>
          </div>

          {comparison && (
            <div className="space-y-3 rounded-md border p-4">
              <div className="flex items-center gap-3">
                <span className="text-sm font-semibold">Score delta:</span>
                <span className={`text-lg font-bold ${(comparison.scoreDelta ?? 0) >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                  {(comparison.scoreDelta ?? 0) >= 0 ? '+' : ''}{comparison.scoreDelta}
                </span>
              </div>
              <div>
                <h4 className="mb-1 text-sm font-semibold">Issue count changes</h4>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(comparison.issueDelta).map(([severity, delta]) => (
                    <Badge key={severity} variant={delta > 0 ? 'destructive' : delta < 0 ? 'success' : 'secondary'}>
                      {severity}: {delta > 0 ? '+' : ''}{delta}
                    </Badge>
                  ))}
                </div>
              </div>
              <div>
                <h4 className="mb-1 text-sm font-semibold">Category score changes</h4>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(comparison.categoryDelta).map(([category, delta]) => (
                    <Badge key={category} variant="outline">
                      {category.replace(/_/g, ' ')}: {delta > 0 ? '+' : ''}{delta}
                    </Badge>
                  ))}
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
