import Link from 'next/link';
import {
  SearchCheck, TrendingUp, KeyRound, DollarSign, FileText, FileBarChart,
  ShieldCheck, Database, Bot, ArrowRight,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

const FEATURES = [
  { icon: SearchCheck, title: 'Website SEO Audit', text: 'SSRF-safe crawler, 60+ technical/on-page checks, Core Web Vitals via PageSpeed Insights, structured data validation and a transparent 0–100 diagnostic score.' },
  { icon: TrendingUp, title: 'SEO Opportunity Finder', text: 'Connect Google Search Console to surface ranking opportunities, low-CTR pages, keyword gaps, declining pages and cannibalization — from your real data.' },
  { icon: KeyRound, title: 'Keyword Research', text: 'GLM keyword ideas plus real search volume/CPC/difficulty from authorized providers. AI suggestions and provider metrics are always clearly separated.' },
  { icon: DollarSign, title: 'Monetization Intelligence', text: 'CPC vs CPM vs RPM kept strictly distinct. Commercial keyword discovery, geographic comparisons and actual publisher revenue via AdSense reporting.' },
  { icon: FileText, title: 'AI Article Optimizer', text: 'Paste, upload or fetch articles; get intent-aware analysis, structure outlines, rewriting modes, accept/reject suggestions and a final SEO package.' },
  { icon: FileBarChart, title: 'Reporting & Planning', text: 'PDF/CSV/JSON reports with full data-source provenance, historical audit comparison, topic clusters and an editorial workflow with cannibalization guards.' },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-muted/40">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <TrendingUp className="h-5 w-5" />
          </div>
          <span className="text-lg font-bold">SEO Intelligence Platform</span>
        </div>
        <nav className="flex items-center gap-3">
          <Link href="/login">
            <Button variant="ghost">Sign in</Button>
          </Link>
          <Link href="/register">
            <Button>Get started</Button>
          </Link>
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-6">
        <section className="py-16 text-center md:py-24">
          <Badge variant="secondary" className="mb-4 gap-1">
            <ShieldCheck className="h-3 w-3" /> White-hat SEO only
          </Badge>
          <h1 className="mx-auto max-w-3xl text-4xl font-extrabold tracking-tight md:text-6xl">
            The AI SEO consultant that <span className="text-primary">never fakes data</span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base text-muted-foreground md:text-lg">
            GLM-powered audits, opportunity finding and article optimization — combined with real metrics from
            Google Search Console, PageSpeed Insights, Google Ads and authorized data providers. Measured data,
            estimates and AI suggestions are always labeled as what they truly are.
          </p>
          <div className="mt-8 flex items-center justify-center gap-4">
            <Link href="/register">
              <Button size="lg">
                Create free account <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <Link href="/login">
              <Button size="lg" variant="outline">
                Sign in
              </Button>
            </Link>
          </div>
        </section>

        <section className="grid gap-4 pb-16 md:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <Card key={f.title}>
              <CardHeader>
                <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <f.icon className="h-5 w-5" />
                </div>
                <CardTitle className="text-base">{f.title}</CardTitle>
                <CardDescription>{f.text}</CardDescription>
              </CardHeader>
            </Card>
          ))}
        </section>

        <section className="grid gap-4 pb-20 md:grid-cols-3">
          <Card>
            <CardHeader>
              <Bot className="mb-2 h-6 w-6 text-primary" />
              <CardTitle className="text-base">GLM orchestration</CardTitle>
              <CardDescription>
                Nine specialized agents (technical SEO, intent, keywords, monetization, rewriting, reporting) with
                Zod-validated structured output, caching, retries and prompt-injection hardening.
              </CardDescription>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader>
              <Database className="mb-2 h-6 w-6 text-primary" />
              <CardTitle className="text-base">Supabase PostgreSQL</CardTitle>
              <CardDescription>
                Row Level Security on every table, per-user data isolation, persistent background job queue and
                full metric provenance (provider, currency, retrieval date).
              </CardDescription>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader>
              <ShieldCheck className="mb-2 h-6 w-6 text-primary" />
              <CardTitle className="text-base">Security-first</CardTitle>
              <CardDescription>
                SSRF-hardened crawler, encrypted OAuth token storage, DB-backed rate limiting, audit logging,
                CSRF protection and strict file-upload validation.
              </CardDescription>
            </CardHeader>
          </Card>
        </section>

        <section className="mb-16 rounded-lg border bg-card p-8 text-center">
          <h2 className="text-2xl font-bold">Honest SEO data, by design</h2>
          <p className="mx-auto mt-2 max-w-2xl text-sm text-muted-foreground">
            When an integration is not connected, the platform shows what is unavailable — it never invents search
            volume, CPC, rankings or revenue. Benchmarks are labeled as estimates. AI output is labeled as AI.
            That is the difference between intelligence and fabrication.
          </p>
        </section>
      </main>

      <footer className="border-t py-8 text-center text-xs text-muted-foreground">
        SEO Intelligence Platform — white-hat SEO tooling. Follows Google Search Essentials; no keyword stuffing,
        cloaking, PBNs or manipulative tactics.
      </footer>
    </div>
  );
}
