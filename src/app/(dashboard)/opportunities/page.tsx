'use client';

import * as React from 'react';
import { TrendingUp, RefreshCw, Check, X, PlugZap, Search } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DataTable } from '@/components/shared/data-table';
import { LoadingCard, ErrorState, EmptyState, DataNotice } from '@/components/shared/states';
import { useApi, apiCall } from '@/hooks/use-api';
import { useToast } from '@/components/ui/toast';
import { formatNumber, scoreColor, formatPercent } from '@/lib/utils';

interface Opportunity {
  id: string;
  type: string;
  url: string;
  queries: string[];
  evidence: Record<string, unknown>;
  recommended_action: string | null;
  explanation: string | null;
  opportunity_score: number | null;
  priority: string | null;
  difficulty: string | null;
  confidence: number | null;
  potential_benefit: string | null;
  data_source: string;
  status: string;
}

export default function OpportunitiesPage() {
  const { toast } = useToast();
  const list = useApi<{ opportunities: Opportunity[] }>('/api/opportunities');
  const gsc = useApi<{
    integrations: { provider: string; status: string; property: string | null; properties: string[] | null; hasStoredCredentials: boolean; lastError: string | null }[];
  }>('/api/integrations');

  const [startDate, setStartDate] = React.useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 3);
    return d.toISOString().slice(0, 10);
  });
  const [endDate, setEndDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [analyzing, setAnalyzing] = React.useState(false);
  const [selected, setSelected] = React.useState<Opportunity | null>(null);

  const gscIntegration = gsc.data?.integrations.find((i) => i.provider === 'search_console');
  const connected = gscIntegration?.hasStoredCredentials;

  const analyze = async () => {
    setAnalyzing(true);
    const res = await apiCall<{ opportunities: Opportunity[]; notes: string[]; dataAvailable: boolean }>('/api/opportunities', 'POST', {
      startDate,
      endDate,
      replaceExisting: true,
    });
    setAnalyzing(false);
    if (!res.ok) {
      toast({ title: 'Analysis failed', description: res.error, variant: 'error' });
      return;
    }
    if (res.data && !res.data.dataAvailable) {
      toast({ title: 'No Search Console data', description: 'Sync GSC data first (Integrations page).', variant: 'warning' });
      return;
    }
    toast({
      title: `Found ${res.data?.opportunities.length ?? 0} opportunities`,
      description: 'Based on your measured GSC data; benchmark comparisons are labeled estimates.',
      variant: 'success',
    });
    await list.refresh();
  };

  const setStatus = async (id: string, status: 'accepted' | 'rejected' | 'done') => {
    const res = await apiCall(`/api/opportunities/${id}`, 'PATCH', { status });
    if (res.ok) {
      toast({ title: `Opportunity ${status}`, variant: 'success' });
      await list.refresh();
    } else {
      toast({ title: 'Update failed', description: res.error, variant: 'error' });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">SEO Opportunities</h1>
        <p className="text-sm text-muted-foreground">
          Ranking opportunities, low-CTR pages, keyword gaps, cannibalization and declines — detected from your Google Search Console data.
        </p>
      </div>

      {!connected && (
        <EmptyState
          title="Google Search Console is not connected"
          description="The opportunity finder runs on your real Search Console measurements (clicks, impressions, CTR, position). Authorize Search Console and sync a property to get started."
          icon={PlugZap}
          action={
            <Link href="/integrations">
              <Button size="sm">
                <PlugZap className="h-4 w-4" /> Connect Search Console
              </Button>
            </Link>
          }
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Analyze opportunities</CardTitle>
          <CardDescription>Date range of synced Search Console data{gscIntegration?.property ? ` · Property: ${gscIntegration.property}` : ''}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="start">Start date</Label>
            <Input id="start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-40" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="end">End date</Label>
            <Input id="end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="w-40" />
          </div>
          <Button onClick={analyze} loading={analyzing} disabled={analyzing}>
            <Search className="h-4 w-4" /> Detect opportunities
          </Button>
          <Button variant="ghost" size="icon" onClick={() => list.refresh()} aria-label="Refresh list">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </CardContent>
      </Card>

      {list.error && <ErrorState message={list.error} onRetry={list.refresh} />}

      <DataNotice>
        Every opportunity is computed from your measured Search Console data. CTR comparisons use internal benchmark estimates
        (labeled). Scores prioritize attention — no ranking or traffic outcomes are guaranteed. Competitor claims are never made
        without retrieved competitor data.
      </DataNotice>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Opportunities ({list.data?.opportunities.length ?? 0})</CardTitle>
        </CardHeader>
        <CardContent>
          {list.loading ? (
            <LoadingCard rows={5} />
          ) : (
            <DataTable
              data={list.data?.opportunities ?? []}
              rowKey={(o) => o.id}
              searchKeys={(o) => `${o.url} ${o.type} ${(o.queries ?? []).join(' ')}`}
              searchPlaceholder="Search URL or query…"
              onRowClick={(o) => setSelected(selected?.id === o.id ? null : o)}
              columns={[
                { key: 'priority', header: 'Priority', render: (o) => <Badge variant={o.priority === 'P1' ? 'destructive' : o.priority === 'P2' ? 'warning' : 'secondary'}>{o.priority ?? '—'}</Badge> },
                { key: 'type', header: 'Type', render: (o) => <span className="text-sm font-medium">{o.type.replace(/_/g, ' ')}</span> },
                { key: 'url', header: 'URL', render: (o) => <span className="block max-w-[240px] truncate font-mono text-xs" title={o.url}>{o.url}</span> },
                { key: 'score', header: 'Score', render: (o) => <span className={`font-bold ${scoreColor(o.opportunity_score)}`}>{o.opportunity_score ?? '—'}</span>, sortable: true, sortValue: (o) => o.opportunity_score },
                { key: 'difficulty', header: 'Difficulty', render: (o) => <Badge variant="outline">{o.difficulty ?? '—'}</Badge> },
                { key: 'confidence', header: 'Confidence', render: (o) => (o.confidence !== null ? `${Math.round(o.confidence)}%` : '—') },
                {
                  key: 'status', header: 'Status', render: (o) => (
                    <div className="flex items-center gap-1">
                      {o.status === 'open' && (
                        <>
                          <Button variant="ghost" size="icon" title="Accept" onClick={(e) => { e.stopPropagation(); void setStatus(o.id, 'accepted'); }}>
                            <Check className="h-4 w-4 text-emerald-600" />
                          </Button>
                          <Button variant="ghost" size="icon" title="Reject" onClick={(e) => { e.stopPropagation(); void setStatus(o.id, 'rejected'); }}>
                            <X className="h-4 w-4 text-red-600" />
                          </Button>
                        </>
                      )}
                      <Badge variant={o.status === 'accepted' ? 'success' : o.status === 'rejected' ? 'secondary' : 'info'}>{o.status}</Badge>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </CardContent>
      </Card>

      {selected && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{selected.type.replace(/_/g, ' ')} — {selected.url}</CardTitle>
            <CardDescription>
              Score {selected.opportunity_score} · confidence {selected.confidence !== null ? `${Math.round(selected.confidence)}%` : '—'} ·{' '}
              {selected.data_source === 'gsc+ai' ? 'GSC data + AI-written explanation (labeled)' : 'GSC data + rules engine'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            {selected.queries?.length > 0 && (
              <div>
                <h4 className="mb-1 font-semibold">Queries</h4>
                <div className="flex flex-wrap gap-1.5">
                  {selected.queries.slice(0, 8).map((q) => (
                    <Badge key={q} variant="secondary">{q}</Badge>
                  ))}
                </div>
              </div>
            )}
            <div>
              <h4 className="mb-1 font-semibold">Evidence (measured)</h4>
              <div className="grid gap-1 rounded-md bg-muted/50 p-3 font-mono text-xs sm:grid-cols-2">
                {Object.entries(selected.evidence ?? {})
                  .filter(([, v]) => typeof v === 'number' || typeof v === 'string')
                  .slice(0, 10)
                  .map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-4">
                      <span className="text-muted-foreground">{k}</span>
                      <span>{typeof v === 'number' && k.includes('ctr') ? formatPercent(v) : String(v)}</span>
                    </div>
                  ))}
              </div>
            </div>
            <div>
              <h4 className="mb-1 font-semibold">Why this matters</h4>
              <p className="leading-relaxed text-muted-foreground">{selected.explanation}</p>
            </div>
            <div>
              <h4 className="mb-1 font-semibold">Recommended action</h4>
              <p className="leading-relaxed">{selected.recommended_action}</p>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
