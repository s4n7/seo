'use client';

import * as React from 'react';
import { Globe2, TrendingUp, RefreshCw, DollarSign, BarChart3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DataTable } from '@/components/shared/data-table';
import { LoadingCard, DataNotice, SourceBadge, ScoreGauge } from '@/components/shared/states';
import { useApi, apiCall } from '@/hooks/use-api';
import { useToast } from '@/components/ui/toast';
import { formatCurrency, formatNumber } from '@/lib/utils';

interface MonetizationMeta {
  industries: { id: string; label: string }[];
  geoMarkets: { code: string; label: string }[];
  definitions: Record<string, { name: string; side: string; unit: string; definition: string; commonMisuse: string }>;
  disclaimer: string;
  providerConfigured: boolean;
  provider: string | null;
}

interface IndustryResult {
  mode: 'industry';
  industry: string;
  keywords: { keyword: string; intent: string; cpc: number | null; currency: string | null; searchVolume: number | null; opportunityScore: number | null; source: string; indicator: { level: string; reasoning: string; basedOn: string } }[];
  dataSources: string[];
  unavailable: string[];
  aiAnalysis: { commercialRelevance: number; monetizationFit: string; advertiserDemandReasoning: string; caveats: string[] } | null;
  notes: string[];
}

interface GeoResult {
  mode: 'geography';
  keyword: string;
  countries: { country: string; volume: number | null; cpc: number | null; currency: string | null; competition: number | null }[];
  dataSources: string[];
  unavailable: string[];
  disclaimer: string;
}

interface RevenueSummary {
  connected: boolean;
  available?: boolean;
  message?: string;
  summary?: {
    revenue: number | null;
    pageViews: number | null;
    rpm: number | null;
    cpm: number | null;
    adImpressions: number | null;
    adClicks: number | null;
    currency: string | null;
    byCountry: { country: string | null; revenue: number | null; rpm: number | null }[];
    daily: { date: string; revenue: number | null; rpm: number | null }[];
    source: string;
  };
}

export default function MonetizationPage() {
  const { toast } = useToast();
  const meta = useApi<MonetizationMeta>('/api/monetization');
  const [industry, setIndustry] = React.useState('finance');
  const [geoKeyword, setGeoKeyword] = React.useState('');
  const [geoCountries, setGeoCountries] = React.useState<string[]>(['US', 'GB', 'CA', 'AU', 'IN', 'NP']);
  const [industryResult, setIndustryResult] = React.useState<IndustryResult | null>(null);
  const [geoResult, setGeoResult] = React.useState<GeoResult | null>(null);
  const [revenue, setRevenue] = React.useState<RevenueSummary | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [revStart, setRevStart] = React.useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return d.toISOString().slice(0, 10);
  });
  const [revEnd, setRevEnd] = React.useState(() => new Date().toISOString().slice(0, 10));

  const runIndustry = async () => {
    setBusy('industry');
    const res = await apiCall<IndustryResult>('/api/monetization', 'POST', { mode: 'industry', industry });
    setBusy(null);
    if (!res.ok) {
      toast({ title: 'Industry research failed', description: res.error, variant: 'error' });
      return;
    }
    setIndustryResult(res.data ?? null);
  };

  const runGeography = async () => {
    if (geoKeyword.trim().length < 2) {
      toast({ title: 'Enter a keyword first', variant: 'warning' });
      return;
    }
    setBusy('geo');
    const res = await apiCall<GeoResult>('/api/monetization', 'POST', { mode: 'geography', keyword: geoKeyword, countries: geoCountries });
    setBusy(null);
    if (!res.ok) {
      toast({ title: 'Geographic research failed', description: res.error, variant: 'error' });
      return;
    }
    setGeoResult(res.data ?? null);
  };

  const syncRevenue = async () => {
    setBusy('revenue');
    const res = await apiCall<RevenueSummary>('/api/monetization/revenue', 'POST', { startDate: revStart, endDate: revEnd });
    setBusy(null);
    if (!res.ok) {
      toast({ title: 'Revenue sync failed', description: res.error, variant: 'error' });
      return;
    }
    setRevenue(res.data ?? null);
    if (res.data && res.data.available === false) {
      toast({ title: 'AdSense not connected', description: res.data.message, variant: 'warning' });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Monetization Intelligence</h1>
        <p className="text-sm text-muted-foreground">
          Commercial keyword opportunities, CPC/CPM/RPM analysis with strict metric distinction, geographic comparisons and actual publisher revenue.
        </p>
      </div>

      <DataNotice>
        <strong>CPC vs CPM vs RPM — never interchangeable:</strong> CPC = advertiser cost per click. CPM = advertiser cost per 1,000 ad
        impressions. RPM = publisher revenue per 1,000 page views (per your reporting provider). High CPC does <strong>not</strong> guarantee high
        publisher RPM.
        {meta.data && <> Current provider: {meta.data.provider ?? 'none (metrics show as unavailable)'}.</>}
      </DataNotice>

      <Tabs defaultValue="industry">
        <TabsList>
          <TabsTrigger value="industry">Commercial keywords</TabsTrigger>
          <TabsTrigger value="geography">Geographic research</TabsTrigger>
          <TabsTrigger value="revenue">Publisher revenue</TabsTrigger>
          <TabsTrigger value="definitions">Metric definitions</TabsTrigger>
        </TabsList>

        <TabsContent value="industry" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Discover commercial keywords by industry</CardTitle>
              <CardDescription>{meta.data?.disclaimer ?? 'Research categories, not automatic proof of high CPC.'}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-end gap-4">
              <div className="w-64 space-y-1.5">
                <Label>Industry</Label>
                <Select value={industry} onValueChange={setIndustry}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(meta.data?.industries ?? []).map((i) => (
                      <SelectItem key={i.id} value={i.id}>{i.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={runIndustry} loading={busy === 'industry'}>
                <TrendingUp className="h-4 w-4" /> Research industry
              </Button>
            </CardContent>
          </Card>

          {busy === 'industry' && <LoadingCard rows={5} title="Researching commercial keywords…" />}

          {industryResult && (
            <>
              {(industryResult.aiAnalysis || industryResult.unavailable.length > 0) && (
                <DataNotice>
                  {industryResult.aiAnalysis && (
                    <>
                      <strong>AI commercial relevance: {industryResult.aiAnalysis.commercialRelevance}/100.</strong>{' '}
                      {industryResult.aiAnalysis.monetizationFit}
                      <br />
                    </>
                  )}
                  {industryResult.unavailable.length > 0 && <>Unavailable: {industryResult.unavailable.join(' · ')}</>}
                </DataNotice>
              )}
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">{industryResult.industry} — commercial keywords</CardTitle>
                </CardHeader>
                <CardContent>
                  <DataTable
                    data={industryResult.keywords}
                    rowKey={(k) => k.keyword}
                    searchKeys={(k) => k.keyword}
                    searchPlaceholder="Search keywords…"
                    columns={[
                      { key: 'keyword', header: 'Keyword', render: (k) => <span className="font-medium">{k.keyword}</span> },
                      { key: 'intent', header: 'Intent', render: (k) => <Badge variant={k.intent === 'transactional' ? 'success' : k.intent === 'commercial' ? 'warning' : 'secondary'}>{k.intent}</Badge> },
                      { key: 'cpc', header: 'CPC (advertiser)', render: (k) => (k.cpc !== null ? formatCurrency(k.cpc, k.currency ?? 'USD') : <span className="text-muted-foreground/60">unavailable</span>), sortable: true, sortValue: (k) => k.cpc },
                      { key: 'volume', header: 'Volume', render: (k) => (k.searchVolume !== null ? formatNumber(k.searchVolume) : <span className="text-muted-foreground/60">unavailable</span>) },
                      { key: 'indicator', header: 'Monetization potential', render: (k) => <Badge variant={k.indicator.level === 'high' ? 'success' : k.indicator.level === 'medium' ? 'warning' : 'secondary'}>{k.indicator.level}</Badge> },
                      { key: 'source', header: 'Source', render: (k) => <SourceBadge source={k.source} /> },
                    ]}
                  />
                </CardContent>
              </Card>
            </>
          )}
        </TabsContent>

        <TabsContent value="geography" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Compare a keyword across countries</CardTitle>
              <CardDescription>Volume and CPC differ per market and currency — commercial value is never identical across countries.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="geokw">Keyword</Label>
                <Input id="geokw" value={geoKeyword} onChange={(e) => setGeoKeyword(e.target.value)} placeholder="e.g. car insurance" className="max-w-sm" />
              </div>
              <div className="flex flex-wrap gap-2">
                {(meta.data?.geoMarkets ?? []).map((m) => (
                  <button
                    key={m.code}
                    type="button"
                    onClick={() => setGeoCountries((prev) => (prev.includes(m.code) ? prev.filter((c) => c !== m.code) : [...prev, m.code]))}
                    className={`rounded-full border px-3 py-1 text-xs font-medium ${geoCountries.includes(m.code) ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground'}`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <Button onClick={runGeography} loading={busy === 'geo'} disabled={geoCountries.length === 0}>
                <Globe2 className="h-4 w-4" /> Compare countries
              </Button>
            </CardContent>
          </Card>

          {geoResult && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">“{geoResult.keyword}” by country</CardTitle>
                {geoResult.unavailable && geoResult.unavailable.length > 0 && <CardDescription>{geoResult.unavailable}</CardDescription>}
              </CardHeader>
              <CardContent>
                <DataTable
                  data={geoResult.countries}
                  rowKey={(c) => c.country}
                  columns={[
                    { key: 'country', header: 'Country', render: (c) => <Badge variant="outline">{c.country}</Badge> },
                    { key: 'volume', header: 'Search volume', render: (c) => (c.volume !== null ? formatNumber(c.volume) : <span className="text-muted-foreground/60">unavailable</span>), sortable: true, sortValue: (c) => c.volume },
                    { key: 'cpc', header: 'CPC (advertiser)', render: (c) => (c.cpc !== null ? formatCurrency(c.cpc, c.currency ?? 'USD') : <span className="text-muted-foreground/60">unavailable</span>), sortable: true, sortValue: (c) => c.cpc },
                    { key: 'competition', header: 'Competition', render: (c) => (c.competition !== null ? `${Math.round(c.competition)}%` : <span className="text-muted-foreground/60">unavailable</span>) },
                  ]}
                />
                <p className="mt-3 text-xs text-muted-foreground">{geoResult.disclaimer}</p>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="revenue" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Publisher revenue (AdSense, authorized reporting)</CardTitle>
              <CardDescription>
                Actual revenue/RPM from your AdSense account. When not connected, the platform shows opportunity indicators — never fabricated income.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-end gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="revstart">Start date</Label>
                <Input id="revstart" type="date" value={revStart} onChange={(e) => setRevStart(e.target.value)} className="w-40" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="revend">End date</Label>
                <Input id="revend" type="date" value={revEnd} onChange={(e) => setRevEnd(e.target.value)} className="w-40" />
              </div>
              <Button onClick={syncRevenue} loading={busy === 'revenue'}>
                <RefreshCw className="h-4 w-4" /> Sync revenue
              </Button>
            </CardContent>
          </Card>

          {revenue && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Revenue summary {revenue.summary ? `(${revenue.summary.currency ?? ''})` : ''}</CardTitle>
                <CardDescription>{revenue.summary?.source ?? revenue.message}</CardDescription>
              </CardHeader>
              <CardContent>
                {revenue.available && revenue.summary ? (
                  <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-5">
                    <MetricTile label="Revenue" value={formatCurrency(revenue.summary.revenue, revenue.summary.currency ?? 'USD')} />
                    <MetricTile label="Page views" value={formatNumber(revenue.summary.pageViews)} />
                    <MetricTile label="RPM (publisher)" value={formatCurrency(revenue.summary.rpm, revenue.summary.currency ?? 'USD')} />
                    <MetricTile label="CPM (advertiser-side)" value={formatCurrency(revenue.summary.cpm, revenue.summary.currency ?? 'USD')} />
                    <MetricTile label="Ad impressions" value={formatNumber(revenue.summary.adImpressions)} />
                    {revenue.summary.byCountry.length > 0 && (
                      <div className="md:col-span-3 lg:col-span-5">
                        <h4 className="mb-2 text-sm font-semibold">By country</h4>
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                          {revenue.summary.byCountry.slice(0, 8).map((c) => (
                            <div key={c.country ?? 'unknown'} className="rounded-md border p-3 text-sm">
                              <div className="font-semibold">{c.country ?? '—'}</div>
                              <div className="text-muted-foreground">revenue {formatCurrency(c.revenue, revenue.summary?.currency ?? 'USD')} · RPM {formatCurrency(c.rpm, revenue.summary?.currency ?? 'USD')}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
                    <BarChart3 className="mr-2 inline h-4 w-4" />
                    {revenue.message ?? 'No actual publisher revenue data. Connect AdSense reporting in Integrations to store real revenue; until then, monetization decisions rely on keyword opportunity indicators (labeled).'}
                  </p>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="definitions" className="space-y-4">
          {(meta.data?.definitions ?? {}).entries &&
            Object.values(meta.data?.definitions ?? {}).map((d) => (
              <Card key={d.name}>
                <CardHeader>
                  <CardTitle className="text-base">{d.name}</CardTitle>
                  <CardDescription>
                    <Badge variant={d.side === 'advertiser' ? 'warning' : 'success'}>{d.side}-side</Badge> · {d.unit}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <p>{d.definition}</p>
                  <p className="rounded-md bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                    <strong>Common misuse:</strong> {d.commonMisuse}
                  </p>
                </CardContent>
              </Card>
            ))}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function MetricTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-card p-4">
      <DollarSign className="h-4 w-4 text-muted-foreground" />
      <div>
        <div className="text-lg font-bold">{value}</div>
        <div className="text-xs text-muted-foreground">{label}</div>
      </div>
    </div>
  );
}
