'use client';

import * as React from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Play, FileDown, Gauge, AlertTriangle, ListChecks, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DataTable, type Column } from '@/components/shared/data-table';
import { LoadingCard, ErrorState, ScoreGauge, DataNotice } from '@/components/shared/states';
import { useApi, apiCall } from '@/hooks/use-api';
import { useToast } from '@/components/ui/toast';
import { formatDate, formatNumber, scoreColor } from '@/lib/utils';

interface AuditList {
  audits: {
    id: string;
    type: string;
    target: string;
    status: string;
    overall_score: number | null;
    pages_total: number | null;
    pages_audited: number | null;
    summary: { methodology?: string; dataSources?: string[]; unavailable?: string[]; issueCounts?: Record<string, number> } | null;
    error: string | null;
    created_at: string;
  }[];
  projects: never[]; // unused here
}

interface AuditDetail {
  audit: AuditList['audits'][number] & { category_scores: Record<string, { score: number; measured: boolean }> };
  pages: { id: string; url: string; final_url: string | null; status_code: number | null; title: string | null; word_count: number | null; scores: { overall?: number } }[];
  issues: {
    id: string;
    page_id: string | null;
    category: string;
    code: string;
    severity: string;
    priority: string;
    title: string;
    description: string;
    evidence: string | null;
    recommendation: string | null;
    example: string | null;
    data_source: string;
  }[];
}

export default function AuditPage() {
  const router = useRouter();
  const params = useSearchParams();
  const auditId = params.get('auditId');
  const { toast } = useToast();

  const list = useApi<{ audits: AuditList['audits'] } & { projects: { id: string; name: string; url: string }[] }>('/api/audits', { pollMs: auditId ? 5000 : 0 });
  const detail = useApi<AuditDetail>(auditId ? `/api/audits/${auditId}` : null, { pollMs: 4000 });
  const setup = useApi<{ migrationsApplied: boolean; hint: string | null }>('/api/setup/status');

  const [target, setTarget] = React.useState('');
  const [auditType, setAuditType] = React.useState('single_page');
  const [urlList, setUrlList] = React.useState('');
  const [maxPages, setMaxPages] = React.useState(25);
  const [projectId, setProjectId] = React.useState<string>('none');
  const [focusKeyword, setFocusKeyword] = React.useState('');
  const [starting, setStarting] = React.useState(false);

  const startAudit = async () => {
    setStarting(true);
    const body: Record<string, unknown> = {
      type: auditType,
      target: target || undefined,
      maxPages,
      focusKeyword: focusKeyword || undefined,
      projectId: projectId === 'none' ? null : projectId,
    };
    if (auditType === 'url_list') {
      body.urlList = urlList.split(/\n|,/).map((u) => u.trim()).filter(Boolean);
    }
    const res = await apiCall<{ auditId: string; jobId: string }>('/api/audits', 'POST', body);
    setStarting(false);
    if (!res.ok) {
      toast({
        title: res.code === 'MIGRATIONS_NOT_APPLIED' ? 'Database setup required' : 'Could not start the audit',
        description: res.detail ?? res.error,
        variant: 'error',
      });
      await setup.refresh();
      return;
    }
    toast({ title: 'Audit queued', description: 'The crawler is running in the background.', variant: 'success' });
    await list.refresh();
    router.push(`/audit?auditId=${res.data?.auditId}`);
  };

  const generateReport = async (format: 'pdf' | 'csv' | 'json') => {
    if (!auditId) return;
    if (format === 'json') {
      window.open(`/api/reports/${auditId}/export?format=json`, '_blank');
      return;
    }
    const res = await apiCall<{ report: { id: string } }>('/api/reports', 'POST', { type: 'audit', sourceId: auditId });
    if (!res.ok) {
      toast({ title: 'Report generation failed', description: res.error, variant: 'error' });
      return;
    }
    window.location.href = `/api/reports/${res.data?.report.id}/export?format=${format}`;
  };

  if (auditId && detail.data) {
    return <AuditDetailView data={detail.data} onBack={() => router.push('/audit')} onRefresh={detail.refresh} onExport={generateReport} loading={detail.loading} />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Website SEO Audit</h1>
        <p className="text-sm text-muted-foreground">
          SSRF-protected crawler that respects robots.txt. Technical, on-page, content and structured-data analysis with a transparent weighted score.
        </p>
      </div>

      {setup.data && setup.data.migrationsApplied === false && (
        <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
          <div className="font-semibold">Database setup required — migrations are not applied</div>
          <p className="mt-1 text-xs leading-relaxed">{setup.data.hint}</p>
          <p className="mt-2 text-xs">
            After applying them, refresh this page and run the audit again. The database layer itself is verified — this is a one-time setup step.
          </p>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Start an audit</CardTitle>
          <CardDescription>Single URL, whole site (sitemap + internal links), or a custom URL list</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Audit type</Label>
              <Select value={auditType} onValueChange={setAuditType}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="single_page">Single page</SelectItem>
                  <SelectItem value="website">Whole website (sitemap + links)</SelectItem>
                  <SelectItem value="sitemap">XML sitemap</SelectItem>
                  <SelectItem value="url_list">URL list</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Project (optional)</Label>
              <Select value={projectId} onValueChange={setProjectId}>
                <SelectTrigger>
                  <SelectValue placeholder="No project" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No project</SelectItem>
                  {(list.data?.projects ?? []).map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {auditType !== 'url_list' ? (
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="target">{auditType === 'single_page' ? 'Page URL' : 'Website or sitemap URL'}</Label>
                <Input id="target" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="https://example.com or https://example.com/sitemap.xml" />
              </div>
            ) : (
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="urllist">URLs (one per line)</Label>
                <Textarea id="urllist" value={urlList} onChange={(e) => setUrlList(e.target.value)} placeholder={'https://example.com/a\nhttps://example.com/b'} rows={4} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="maxpages">Max pages</Label>
              <Input id="maxpages" type="number" min={1} max={100} value={maxPages} onChange={(e) => setMaxPages(Number(e.target.value) || 25)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="focus">Focus keyword (optional)</Label>
              <Input id="focus" value={focusKeyword} onChange={(e) => setFocusKeyword(e.target.value)} placeholder="e.g. best crm software" />
            </div>
          </div>
          <Button onClick={startAudit} loading={starting} disabled={starting || (!target && auditType !== 'url_list')}>
            <Play className="h-4 w-4" /> Run audit
          </Button>
        </CardContent>
      </Card>

      {error(list.error, list.refresh)}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Audit history</CardTitle>
        </CardHeader>
        <CardContent>
          {list.loading ? (
            <LoadingCard rows={4} />
          ) : (
            <DataTable
              data={list.data?.audits ?? []}
              rowKey={(a) => a.id}
              searchKeys={(a) => `${a.target} ${a.type} ${a.status}`}
              searchPlaceholder="Search audits…"
              onRowClick={(a) => router.push(`/audit?auditId=${a.id}`)}
              columns={[
                { key: 'target', header: 'Target', render: (a) => <span className="max-w-[280px] truncate font-medium">{a.target}</span>, sortable: true, sortValue: (a) => a.target },
                { key: 'type', header: 'Type', render: (a) => <Badge variant="secondary">{a.type.replace(/_/g, ' ')}</Badge> },
                { key: 'status', header: 'Status', render: (a) => <Badge variant={a.status === 'completed' ? 'success' : a.status === 'failed' ? 'destructive' : a.status === 'pending' ? 'secondary' : 'warning'}>{a.status}</Badge> },
                { key: 'score', header: 'Score', render: (a) => <span className={`font-bold ${scoreColor(a.overall_score)}`}>{a.overall_score ?? '—'}</span>, sortable: true, sortValue: (a) => a.overall_score },
                { key: 'pages', header: 'Pages', render: (a) => `${a.pages_audited ?? 0}/${a.pages_total ?? '—'}` },
                { key: 'created', header: 'Date', render: (a) => formatDate(a.created_at), sortable: true, sortValue: (a) => a.created_at },
              ]}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function error(msg: string | null, retry: () => void) {
  return msg ? <ErrorState message={msg} onRetry={retry} /> : null;
}

function AuditDetailView({
  data,
  onBack,
  onRefresh,
  onExport,
  loading,
}: {
  data: AuditDetail;
  onBack: () => void;
  onRefresh: () => void;
  onExport: (format: 'pdf' | 'csv' | 'json') => void;
  loading: boolean;
}) {
  const { audit, pages, issues } = data;
  const severityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  const sortedIssues = [...issues].sort((a, b) => (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9));
  const categoryEntries = Object.entries(audit.category_scores ?? {});

  const issueColumns: Column<AuditDetail['issues'][number]>[] = [
    { key: 'severity', header: 'Severity', render: (i) => <Badge variant={i.severity === 'critical' ? 'destructive' : i.severity === 'high' ? 'warning' : 'secondary'}>{i.severity}</Badge> },
    { key: 'title', header: 'Issue', render: (i) => <span className="font-medium">{i.title}</span> },
    { key: 'category', header: 'Category', render: (i) => <Badge variant="outline">{i.category.replace(/_/g, ' ')}</Badge> },
    { key: 'evidence', header: 'Evidence', render: (i) => <span className="block max-w-[260px] truncate text-xs text-muted-foreground" title={i.evidence ?? ''}>{i.evidence ?? '—'}</span> },
    { key: 'recommendation', header: 'Recommendation', render: (i) => <span className="block max-w-[320px] truncate text-xs" title={i.recommendation ?? ''}>{i.recommendation ?? '—'}</span> },
    { key: 'source', header: 'Source', render: (i) => (i.data_source === 'ai' ? <Badge variant="info">AI</Badge> : <Badge variant="secondary">Rules</Badge>) },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={onBack}>
          ← Back to audits
        </Button>
        <h1 className="min-w-0 flex-1 truncate text-xl font-bold">{audit.target}</h1>
        <Badge variant={audit.status === 'completed' ? 'success' : audit.status === 'failed' ? 'destructive' : 'warning'}>{audit.status}</Badge>
        <Button variant="ghost" size="icon" onClick={onRefresh} aria-label="Refresh">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Overall score</CardTitle>
          </CardHeader>
          <CardContent className="flex justify-center">
            <ScoreGauge score={audit.overall_score} label="Internal diagnostic (0–100)" size={140} />
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Category scores</CardTitle>
            <CardDescription>
              {audit.summary?.methodology?.slice(0, 130) ?? 'Weighted: technical 25 / on-page 25 / content 25 / linking 10 / performance 10 / structured data 5. Unmeasured categories are excluded and renormalized.'}…
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2">
            {categoryEntries.map(([category, val]) => (
              <div key={category} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                <span className="capitalize">{category.replace(/_/g, ' ')}{!val.measured && <Badge variant="secondary" className="ml-2">unmeasured</Badge>}</span>
                <span className={`font-bold ${scoreColor(val.score)}`}>{val.score}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <StatBadge icon={AlertTriangle} label="Critical" value={issues.filter((i) => i.severity === 'critical').length} />
        <StatBadge icon={AlertTriangle} label="High" value={issues.filter((i) => i.severity === 'high').length} />
        <StatBadge icon={ListChecks} label="Total issues" value={issues.length} />
        <StatBadge icon={Gauge} label="Pages" value={pages.length} />
      </div>

      {(audit.summary?.dataSources?.length ?? 0) > 0 && (
        <DataNotice>
          <strong>Data sources:</strong> {(audit.summary?.dataSources ?? []).join(' · ')}
          {(audit.summary?.unavailable?.length ?? 0) > 0 && (
            <>
              <br />
              <strong>Unavailable:</strong> {(audit.summary?.unavailable ?? []).join(' · ')}
            </>
          )}
        </DataNotice>
      )}

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => onExport('pdf')}>
          <FileDown className="h-4 w-4" /> PDF report
        </Button>
        <Button variant="outline" size="sm" onClick={() => onExport('csv')}>
          <FileDown className="h-4 w-4" /> CSV
        </Button>
        <Button variant="outline" size="sm" onClick={() => onExport('json')}>
          <FileDown className="h-4 w-4" /> JSON
        </Button>
      </div>

      <Tabs defaultValue="issues">
        <TabsList>
          <TabsTrigger value="issues">Issues ({issues.length})</TabsTrigger>
          <TabsTrigger value="pages">Pages ({pages.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="issues">
          <Card>
            <CardContent className="pt-6">
              <DataTable
                data={sortedIssues}
                rowKey={(i) => i.id}
                columns={issueColumns}
                searchKeys={(i) => `${i.title} ${i.category} ${i.severity} ${i.evidence ?? ''}`}
                searchPlaceholder="Search issues…"
                emptyMessage={audit.status === 'processing' ? 'Audit running — issues appear as pages are analyzed.' : 'No issues found.'}
              />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="pages">
          <Card>
            <CardContent className="pt-6">
              <DataTable
                data={pages}
                rowKey={(p) => p.id}
                searchKeys={(p) => p.url}
                searchPlaceholder="Search pages…"
                columns={[
                  { key: 'url', header: 'URL', render: (p) => <span className="block max-w-[320px] truncate font-medium" title={p.url}>{p.url}</span>, sortable: true, sortValue: (p) => p.url },
                  { key: 'status', header: 'HTTP', render: (p) => (p.status_code && p.status_code >= 400 ? <Badge variant="destructive">{p.status_code}</Badge> : <span>{p.status_code ?? '—'}</span>) },
                  { key: 'title', header: 'Title', render: (p) => <span className="block max-w-[220px] truncate" title={p.title ?? ''}>{p.title ?? '—'}</span> },
                  { key: 'words', header: 'Words', render: (p) => formatNumber(p.word_count), sortable: true, sortValue: (p) => p.word_count },
                  { key: 'score', header: 'Score', render: (p) => <span className={`font-bold ${scoreColor(p.scores?.overall ?? null)}`}>{p.scores?.overall ?? '—'}</span>, sortable: true, sortValue: (p) => p.scores?.overall ?? null },
                ]}
              />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function StatBadge({ icon: Icon, label, value }: { icon: React.ComponentType<{ className?: string }>; label: string; value: number }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-card p-4">
      <Icon className="h-5 w-5 text-muted-foreground" />
      <div>
        <div className="text-xl font-bold">{value}</div>
        <div className="text-xs text-muted-foreground">{label}</div>
      </div>
    </div>
  );
}
