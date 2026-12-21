'use client';

import * as React from 'react';
import { Search, Download, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DataTable } from '@/components/shared/data-table';
import { LoadingCard, ErrorState, DataNotice, SourceBadge } from '@/components/shared/states';
import { apiCall } from '@/hooks/use-api';
import { useToast } from '@/components/ui/toast';
import { formatNumber, formatCurrency } from '@/lib/utils';

interface KeywordRow {
  keyword: string;
  intent: string;
  categories: string[];
  searchVolume: number | null;
  cpc: number | null;
  currency: string | null;
  competition: number | null;
  difficulty: number | null;
  provider: string | null;
  retrievedAt: string | null;
  source: string;
  opportunityScore: number | null;
  relevance: number | null;
}

const INTENTS = ['all', 'informational', 'commercial', 'transactional'] as const;
const COUNTRIES = ['US', 'GB', 'CA', 'AU', 'IN', 'NP', 'DE', 'FR'] as const;

export default function KeywordsPage() {
  const { toast } = useToast();
  const [seed, setSeed] = React.useState('');
  const [country, setCountry] = React.useState<string>('US');
  const [language, setLanguage] = React.useState('en');
  const [intent, setIntent] = React.useState<string>('all');
  const [researching, setResearching] = React.useState(false);
  const [results, setResults] = React.useState<{
    keywords: KeywordRow[];
    clusters: { name: string; keywords: string[] }[];
    dataSources: string[];
    unavailable: string[];
    providerConfigured: boolean;
    aiGeneratedCount: number;
    methodology: string;
  } | null>(null);
  const [filter, setFilter] = React.useState<string>('default');

  const research = async () => {
    if (seed.trim().length < 2) {
      toast({ title: 'Enter a seed keyword', variant: 'warning' });
      return;
    }
    setResearching(true);
    const res = await apiCall<typeof results & { keywords: KeywordRow[] }>('/api/keywords/research', 'POST', {
      seed,
      country,
      language,
      intent,
    });
    setResearching(false);
    if (!res.ok) {
      toast({ title: 'Research failed', description: res.error, variant: 'error' });
      return;
    }
    setResults(res.data ?? null);
    toast({
      title: `${res.data?.keywords.length ?? 0} keywords generated`,
      description: res.data?.providerConfigured ? 'Provider metrics attached where available.' : 'No keyword provider configured — metrics show as unavailable (never fabricated).',
      variant: 'success',
    });
  };

  const exportCsv = () => {
    if (!results) return;
    const header = 'keyword,intent,categories,search_volume,cpc,currency,competition,difficulty,provider,retrieved_at,data_source,opportunity_score';
    const rows = results.keywords.map((k) =>
      [
        JSON.stringify(k.keyword),
        k.intent,
        JSON.stringify(k.categories.join('|')),
        k.searchVolume ?? '',
        k.cpc ?? '',
        k.currency ?? '',
        k.competition ?? '',
        k.difficulty ?? '',
        k.provider ?? '',
        k.retrievedAt ?? '',
        k.source,
        k.opportunityScore ?? '',
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `keywords-${seed.replace(/\s+/g, '-')}-${country}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filtered = React.useMemo(() => {
    if (!results) return [];
    let list = [...results.keywords];
    switch (filter) {
      case 'highest_cpc':
        list = list.filter((k) => k.cpc !== null).sort((a, b) => (b.cpc ?? 0) - (a.cpc ?? 0));
        break;
      case 'highest_volume':
        list = list.filter((k) => k.searchVolume !== null).sort((a, b) => (b.searchVolume ?? 0) - (a.searchVolume ?? 0));
        break;
      case 'lowest_difficulty':
        list = list.filter((k) => k.difficulty !== null).sort((a, b) => (a.difficulty ?? 999) - (b.difficulty ?? 999));
        break;
      case 'commercial_intent':
        list = list.filter((k) => k.intent === 'commercial');
        break;
      case 'transactional_intent':
        list = list.filter((k) => k.intent === 'transactional');
        break;
      case 'long_tail':
        list = list.filter((k) => k.keyword.trim().split(/\s+/).length >= 4);
        break;
      case 'questions':
        list = list.filter((k) => /^(what|why|how|when|where|who|which|can|do|does|is|are|should)\b/i.test(k.keyword));
        break;
      case 'high_opportunity':
        list = list.filter((k) => k.opportunityScore !== null).sort((a, b) => (b.opportunityScore ?? 0) - (a.opportunityScore ?? 0));
        break;
    }
    return list;
  }, [results, filter]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Keyword Research</h1>
        <p className="text-sm text-muted-foreground">
          GLM keyword ideas + real provider metrics (volume, CPC, difficulty). Unavailable metrics are shown as unavailable — never zero or invented.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Research keywords</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-4">
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="seed">Seed keyword or topic</Label>
              <Input id="seed" value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="e.g. project management software" onKeyDown={(e) => e.key === 'Enter' && research()} />
            </div>
            <div className="space-y-1.5">
              <Label>Country</Label>
              <Select value={country} onValueChange={setCountry}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {COUNTRIES.map((c) => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Intent filter</Label>
              <Select value={intent} onValueChange={setIntent}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INTENTS.map((i) => (
                    <SelectItem key={i} value={i}>{i}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={research} loading={researching} disabled={researching}>
              <Search className="h-4 w-4" /> Research
            </Button>
            <div className="w-48">
              <Select value={filter} onValueChange={setFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="Filter" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">No filter</SelectItem>
                  <SelectItem value="highest_cpc">Highest CPC</SelectItem>
                  <SelectItem value="highest_volume">Highest volume</SelectItem>
                  <SelectItem value="lowest_difficulty">Lowest difficulty</SelectItem>
                  <SelectItem value="commercial_intent">Commercial intent</SelectItem>
                  <SelectItem value="transactional_intent">Transactional intent</SelectItem>
                  <SelectItem value="long_tail">Long-tail</SelectItem>
                  <SelectItem value="questions">Question keywords</SelectItem>
                  <SelectItem value="high_opportunity">Opportunity score</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {results && (
              <Button variant="outline" size="sm" onClick={exportCsv}>
                <Download className="h-4 w-4" /> Export CSV
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {researching && <LoadingCard rows={6} title="Researching keywords…" />}

      {results && (
        <>
          <DataNotice>
            <strong>Data sources:</strong> {results.dataSources.join(' · ') || 'AI suggestions only'}
            {results.unavailable.length > 0 && (
              <>
                <br />
                <strong>Unavailable:</strong> {results.unavailable.join(' · ')}
              </>
            )}
            <br />
            {results.methodology}
          </DataNotice>

          {results.clusters.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Topic clusters</CardTitle>
                <CardDescription>Groups based on topical relevance and search intent</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {results.clusters.slice(0, 10).map((c) => (
                  <div key={c.name} className="rounded-md border p-2.5 text-xs">
                    <span className="font-semibold">{c.name}</span>
                    <span className="ml-1 text-muted-foreground">({c.keywords.length} keywords)</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Keywords ({filtered.length})</CardTitle>
            </CardHeader>
            <CardContent>
              <DataTable
                data={filtered}
                rowKey={(k) => k.keyword}
                searchKeys={(k) => k.keyword}
                searchPlaceholder="Search keywords…"
                columns={[
                  { key: 'keyword', header: 'Keyword', render: (k) => <span className="font-medium">{k.keyword}</span>, sortable: true, sortValue: (k) => k.keyword },
                  { key: 'intent', header: 'Intent', render: (k) => <Badge variant={k.intent === 'transactional' ? 'success' : k.intent === 'commercial' ? 'warning' : 'secondary'}>{k.intent}</Badge> },
                  { key: 'volume', header: 'Volume', render: (k) => (k.searchVolume !== null ? formatNumber(k.searchVolume) : <span className="text-muted-foreground/60">unavailable</span>), sortable: true, sortValue: (k) => k.searchVolume },
                  { key: 'cpc', header: 'CPC', render: (k) => (k.cpc !== null ? formatCurrency(k.cpc, k.currency ?? 'USD') : <span className="text-muted-foreground/60">unavailable</span>), sortable: true, sortValue: (k) => k.cpc },
                  { key: 'competition', header: 'Competition', render: (k) => (k.competition !== null ? `${Math.round(k.competition)}%` : <span className="text-muted-foreground/60">unavailable</span>) },
                  { key: 'difficulty', header: 'Difficulty', render: (k) => (k.difficulty !== null ? Math.round(k.difficulty) : <span className="text-muted-foreground/60">unavailable</span>), sortable: true, sortValue: (k) => k.difficulty },
                  { key: 'score', header: 'Opportunity', render: (k) => <span className="font-bold">{k.opportunityScore ?? '—'}</span>, sortable: true, sortValue: (k) => k.opportunityScore },
                  { key: 'source', header: 'Source', render: (k) => <SourceBadge source={k.source} /> },
                ]}
                emptyMessage="No keywords match this filter."
              />
              <p className="mt-3 text-xs text-muted-foreground">
                All research results are saved to your keyword library automatically (upserted with provider provenance). Use the Content Planner to group them into clusters and assign them to articles.
              </p>
            </CardContent>
          </Card>
        </>
      )}
      {!results && !researching && (
        <div className="flex items-center gap-2 rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
          <Info className="h-4 w-4" /> Enter a seed keyword and run research. Results include AI-labeled ideas and, when a provider is connected, real volume/CPC data with retrieval dates.
        </div>
      )}
    </div>
  );
}
