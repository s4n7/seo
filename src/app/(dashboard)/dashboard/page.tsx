'use client';

import Link from 'next/link';
import {
  Globe, FileSearch, Gauge, AlertTriangle, TrendingUp, FileText, KeyRound,
  MousePointerClick, Eye, Percent, Target, DollarSign, Activity,
} from 'lucide-react';
import { useApi } from '@/hooks/use-api';
import { StatCard, LoadingCard, ErrorState, EmptyState, ScoreGauge } from '@/components/shared/states';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TrendLineChart, TrendAreaChart, DistributionBarChart, DistributionPieChart } from '@/components/charts/charts';
import { formatNumber, formatPercent, formatDate, scoreColor } from '@/lib/utils';

interface DashboardData {
  stats: {
    totalProjects: number;
    totalAudits: number;
    pagesAudited: number;
    averageSeoScore: number | null;
    criticalIssues: number;
    highIssues: number;
    highPriorityOpportunities: number;
    articlesAnalyzed: number;
    keywordsResearched: number;
    highCpcKeywords: { id: string; keyword: string; cpc: number | null }[];
    organicClicks: number;
    organicImpressions: number;
    averageCtr: number | null;
    averagePosition: number | null;
    gscDataAvailable: boolean;
  };
  charts: {
    healthTrend: { date: string; score: number }[];
    trafficTrend: { date: string; clicks: number; impressions: number }[];
    keywordOpportunityDistribution: { high: number; medium: number; low: number; unscored: number };
    issueDistribution: { severity: string; count: number }[];
    opportunityTypes: Record<string, number>;
    topOpportunities: { id: string; type: string; url: string; score: number | null; priority: string | null }[];
  };
  recentAudits: { id: string; status: string; score: number | null; pages: number | null; created_at: string }[];
  recentReports: { id: string; type: string; title: string; created_at: string }[];
  pendingJobs: { id: string; type: string; status: string; error: string | null; created_at: string }[];
}

export default function DashboardPage() {
  const { data, error, loading, refresh } = useApi<DashboardData>('/api/dashboard', { pollMs: 15000 });

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <LoadingCard key={i} rows={2} />
          ))}
        </div>
      </div>
    );
  }
  if (error) return <ErrorState message={error} onRetry={refresh} />;
  if (!data) return null;

  const s = data.stats;
  const kwDistribution = [
    { name: 'High (70+)', value: data.charts.keywordOpportunityDistribution.high },
    { name: 'Medium', value: data.charts.keywordOpportunityDistribution.medium },
    { name: 'Low', value: data.charts.keywordOpportunityDistribution.low },
  ];
  const opportunityTypes = Object.entries(data.charts.opportunityTypes).map(([type, count]) => ({
    name: type.replace(/_/g, ' ').split(' ').map((w) => w.charAt(0).toUpperCase()).join(' ').slice(0, 14),
    count,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Dashboard</h1>
        <p className="text-sm text-muted-foreground">All values come from your stored data. Nothing is fabricated.</p>
      </div>

      {/* Key metrics */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Monitored websites" value={s.totalProjects} icon={Globe} />
        <StatCard title="Audited pages" value={s.pagesAudited} icon={FileSearch} />
        <StatCard title="Average SEO score" value={s.averageSeoScore ?? '—'} icon={Gauge} hint="Internal diagnostic (0–100), not a Google score" accent={s.averageSeoScore !== null ? (s.averageSeoScore >= 80 ? 'success' : s.averageSeoScore >= 60 ? 'warning' : 'danger') : undefined} />
        <StatCard title="Critical issues" value={s.criticalIssues} icon={AlertTriangle} accent={s.criticalIssues > 0 ? 'danger' : 'success'} />
        <StatCard title="High-priority opportunities" value={s.highPriorityOpportunities} icon={TrendingUp} accent="info" />
        <StatCard title="Articles analyzed" value={s.articlesAnalyzed} icon={FileText} />
        <StatCard title="Keywords researched" value={s.keywordsResearched} icon={KeyRound} />
        <StatCard title="High-CPC keywords" value={s.highCpcKeywords.length} icon={DollarSign} hint={s.highCpcKeywords.length > 0 ? `Top: ${s.highCpcKeywords[0].keyword.slice(0, 24)} ($${s.highCpcKeywords[0].cpc})` : 'Connect a keyword provider'} />
      </div>

      {/* GSC metrics */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">Organic search performance</CardTitle>
            <CardDescription>
              {s.gscDataAvailable ? 'Measured data from Google Search Console' : 'No Search Console data synced yet — connect GSC in Integrations'}
            </CardDescription>
          </div>
          <Link href="/integrations">
            <Button variant="outline" size="sm">Connect</Button>
          </Link>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-4">
            <StatCard title="Organic clicks" value={formatNumber(s.organicClicks)} icon={MousePointerClick} />
            <StatCard title="Impressions" value={formatNumber(s.organicImpressions)} icon={Eye} />
            <StatCard title="Average CTR" value={s.averageCtr !== null ? `${s.averageCtr}%` : '—'} icon={Percent} />
            <StatCard title="Average position" value={s.averagePosition ?? '—'} icon={Target} />
          </div>
        </CardContent>
      </Card>

      {/* Charts */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">SEO health trend</CardTitle>
            <CardDescription>Audit scores over time (internal diagnostic)</CardDescription>
          </CardHeader>
          <CardContent>
            <TrendLineChart data={data.charts.healthTrend} xKey="date" yKey="score" label="Audit score" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Organic traffic trend</CardTitle>
            <CardDescription>GSC clicks &amp; impressions by date</CardDescription>
          </CardHeader>
          <CardContent>
            <TrendAreaChart
              data={data.charts.trafficTrend}
              xKey="date"
              series={[
                { key: 'clicks', label: 'Clicks' },
                { key: 'impressions', label: 'Impressions' },
              ]}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Keyword opportunity distribution</CardTitle>
            <CardDescription>Composite opportunity scores of researched keywords</CardDescription>
          </CardHeader>
          <CardContent>
            <DistributionPieChart data={kwDistribution} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">SEO issue distribution</CardTitle>
            <CardDescription>Critical &amp; high severity across audits</CardDescription>
          </CardHeader>
          <CardContent>
            <DistributionBarChart data={data.charts.issueDistribution.map((d) => ({ ...d, name: d.severity }))} nameKey="name" valueKey="count" />
          </CardContent>
        </Card>
      </div>

      {/* Top opportunities */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">Commercial &amp; content opportunities</CardTitle>
            <CardDescription>Top open opportunities by score</CardDescription>
          </div>
          <Link href="/opportunities">
            <Button variant="outline" size="sm">View all</Button>
          </Link>
        </CardHeader>
        <CardContent>
          {data.charts.topOpportunities.length === 0 ? (
            <EmptyState
              title="No opportunities detected yet"
              description="Connect Google Search Console, sync a property, and run the opportunity analysis."
              icon={TrendingUp}
              action={
                <Link href="/integrations">
                  <Button size="sm">Set up Search Console</Button>
                </Link>
              }
            />
          ) : (
            <div className="space-y-2">
              {data.charts.topOpportunities.slice(0, 5).map((o) => (
                <div key={o.id} className="flex items-center gap-3 rounded-md border p-3 text-sm">
                  <Badge variant={o.priority === 'P1' ? 'destructive' : o.priority === 'P2' ? 'warning' : 'secondary'}>{o.priority ?? '—'}</Badge>
                  <span className="font-medium">{o.type.replace(/_/g, ' ')}</span>
                  <span className="truncate text-muted-foreground">{o.url}</span>
                  <span className={`ml-auto font-bold ${scoreColor(o.score)}`}>{o.score ?? '—'}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Recent activity */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent audits</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.recentAudits.length === 0 && <p className="text-sm text-muted-foreground">No audits yet.</p>}
            {data.recentAudits.map((a) => (
              <Link key={a.id} href={`/audit?auditId=${a.id}`} className="flex items-center gap-2 rounded-md border p-2.5 text-sm hover:bg-accent">
                <Badge variant={a.status === 'completed' ? 'success' : a.status === 'failed' ? 'destructive' : 'warning'}>{a.status}</Badge>
                <span className={scoreColor(a.score)}>{a.score ?? '—'}</span>
                <span className="ml-auto text-xs text-muted-foreground">{formatDate(a.created_at)}</span>
              </Link>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent reports</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.recentReports.length === 0 && <p className="text-sm text-muted-foreground">No reports yet.</p>}
            {data.recentReports.map((r) => (
              <Link key={r.id} href={`/reports/${r.id}`} className="flex items-center gap-2 rounded-md border p-2.5 text-sm hover:bg-accent">
                <Badge variant="secondary">{r.type}</Badge>
                <span className="truncate">{r.title}</span>
              </Link>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">Pending jobs</CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent className="space-y-2">
            {data.pendingJobs.length === 0 && <p className="text-sm text-muted-foreground">Queue is clear.</p>}
            {data.pendingJobs.map((j) => (
              <div key={j.id} className="flex items-center gap-2 rounded-md border p-2.5 text-sm">
                <Badge variant={j.status === 'processing' ? 'info' : 'secondary'}>{j.status}</Badge>
                <span className="truncate">{j.type.replace(/_/g, ' ')}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
