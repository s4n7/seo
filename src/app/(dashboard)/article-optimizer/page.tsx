'use client';

import * as React from 'react';
import { FileUp, Link2, ClipboardPaste, Wand2, Check, X, FileDown, RefreshCw, ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DataTable } from '@/components/shared/data-table';
import { ScoreGauge, DataNotice, LoadingCard } from '@/components/shared/states';
import { apiCall } from '@/hooks/use-api';
import { useToast } from '@/components/ui/toast';
import { formatDate } from '@/lib/utils';

interface AnalysisResult {
  analysis: {
    score: number;
    categories: { category: string; weight: number; score: number; explanation: string }[];
    issues: { code: string; title: string; description: string; evidence: string; recommendation: string; severity: string }[];
    facts: {
      wordCount: number;
      headings: { level: number; text: string }[];
      faqSection: boolean;
      conclusionSection: boolean;
      ctaSignals: string[];
      internalLinkCount: number;
      externalLinkCount: number;
      imageCount: number;
      keyword: { focus: string | null; density: number | null; inTitle: boolean; inH1: boolean; stuffing: boolean } | null;
      intent: string;
      readability: { fleschScore: number | null; label: string; avgSentenceLength: number | null };
    };
    methodology: string;
  };
  aiAvailable: boolean;
}

interface OptimizeResult {
  analysisId: string | null;
  aiUsed: boolean;
  analysis: AnalysisResult['analysis'];
  reAnalysis: AnalysisResult['analysis'] | null;
  suggestions: { id: string; mode: string; label: string; original: string; suggested: string; rationale: string; status: string }[];
  metadata: { seoTitle: string; metaDescription: string; focusKeyphrase: string; secondaryKeywords: string[]; slug: string; ogTitle: string; ogDescription: string } | null;
  finalPackage: {
    optimizedArticle: string;
    metadata: OptimizeResult['metadata'];
    h1: string;
    h2h3: { level: number; text: string }[];
    faqs: { question: string; answer: string }[];
    imageAltSuggestions: string[];
    internalLinkSuggestions: { anchor: string; target: string; reason: string }[];
    externalSourceSuggestions: { title: string; url: string; reason: string }[];
    seoScore: number;
    remainingIssues: string[];
  } | null;
  notes: string[];
}

const IMPROVEMENT_MODES = [
  { id: 'metadata_only', label: 'Metadata only' },
  { id: 'structure', label: 'Structure improvement' },
  { id: 'introduction', label: 'Introduction' },
  { id: 'section_rewrite', label: 'Section rewrite' },
  { id: 'full_rewrite', label: 'Full rewrite' },
  { id: 'readability', label: 'Readability' },
  { id: 'topical_expansion', label: 'Topical expansion' },
  { id: 'faq', label: 'FAQ generation' },
  { id: 'internal_links', label: 'Internal links' },
];

export default function ArticleOptimizerPage() {
  const { toast } = useToast();
  const [mode, setMode] = React.useState<'paste' | 'upload' | 'url'>('paste');
  const [content, setContent] = React.useState('');
  const [file, setFile] = React.useState<File | null>(null);
  const [url, setUrl] = React.useState('');
  const [title, setTitle] = React.useState('');
  const [topic, setTopic] = React.useState('');
  const [focusKeyword, setFocusKeyword] = React.useState('');
  const [category, setCategory] = React.useState('general');
  const [articleId, setArticleId] = React.useState<string | null>(null);
  const [analysis, setAnalysis] = React.useState<AnalysisResult | null>(null);
  const [optimization, setOptimization] = React.useState<OptimizeResult | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [improvementModes, setImprovementModes] = React.useState<string[]>(['metadata_only', 'faq', 'structure']);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const createArticle = async (): Promise<string | null> => {
    if (articleId) return articleId;
    if (mode === 'paste' && content.trim().length < 50) {
      toast({ title: 'Paste at least ~50 words of article content', variant: 'warning' });
      return null;
    }
    if (mode === 'url' && !url.startsWith('http')) {
      toast({ title: 'Enter a valid article URL', variant: 'warning' });
      return null;
    }
    if (mode === 'upload' && !file) {
      toast({ title: 'Choose a DOCX / PDF / TXT / MD file', variant: 'warning' });
      return null;
    }

    setBusy('create');
    let res;
    if (mode === 'upload' && file) {
      const form = new FormData();
      form.append('file', file);
      form.append('topic', topic);
      if (focusKeyword) form.append('focusKeyword', focusKeyword);
      if (title) form.append('title', title);
      try {
        const fetchRes = await fetch('/api/articles/upload', { method: 'POST', body: form });
        const json = await fetchRes.json();
        if (!fetchRes.ok) {
          toast({ title: 'Upload failed', description: json.error, variant: 'error' });
          setBusy(null);
          return null;
        }
        setArticleId(json.articleId);
        setBusy(null);
        toast({ title: 'Article uploaded', description: `${json.wordCount} words extracted`, variant: 'success' });
        return json.articleId as string;
      } catch {
        toast({ title: 'Upload failed', variant: 'error' });
        setBusy(null);
        return null;
      }
    } else {
      res = await apiCall<{ articleId: string }>('/api/articles', 'POST', {
        title: title || null,
        content: mode === 'paste' ? content : undefined,
        sourceType: mode === 'url' ? 'url' : 'paste',
        sourceUrl: mode === 'url' ? url : null,
        topic: topic || null,
        focusKeyword: focusKeyword || null,
        category,
      });
      setBusy(null);
      if (!res.ok) {
        toast({ title: 'Could not save the article', description: res.error, variant: 'error' });
        return null;
      }
      setArticleId(res.data?.articleId ?? null);
      return res.data?.articleId ?? null;
    }
  };

  const runAnalysis = async () => {
    const id = await createArticle();
    if (!id) return;
    setBusy('analyze');
    const res = await apiCall<AnalysisResult>(`/api/articles/${id}/analyze`, 'POST', {});
    setBusy(null);
    if (!res.ok) {
      toast({ title: 'Analysis failed', description: res.error, variant: 'error' });
      return;
    }
    setAnalysis(res.data ?? null);
    setOptimization(null);
  };

  const runOptimization = async () => {
    const id = await createArticle();
    if (!id) return;
    setBusy('optimize');
    const res = await apiCall<OptimizeResult>(`/api/articles/${id}/optimize`, 'POST', {
      modes: improvementModes.length > 0 ? improvementModes : ['metadata_only'],
      proposedTitle: title || null,
      topic: topic || null,
      focusKeyword: focusKeyword || null,
    });
    setBusy(null);
    if (!res.ok) {
      toast({ title: 'Optimization failed', description: res.error, variant: 'error' });
      return;
    }
    setOptimization(res.data ?? null);
    if (res.data && !res.data.aiUsed) {
      toast({ title: 'Optimization complete (deterministic mode)', description: 'GLM is not configured — metadata and structural guidance only; no AI rewriting.', variant: 'warning' });
    } else {
      toast({ title: 'Optimization complete', variant: 'success' });
    }
  };

  const reviewSuggestion = async (suggestionId: string, action: 'accept' | 'reject') => {
    if (!optimization?.analysisId || !articleId) return;
    const res = await apiCall(`/api/articles/${articleId}/suggestions`, 'PATCH', {
      analysisId: optimization.analysisId,
      suggestionId,
      action,
      applyContent: action === 'accept' && optimization.finalPackage !== null && suggestionId === 'metadata',
    });
    if (res.ok) {
      setOptimization((prev) => (prev ? { ...prev, suggestions: prev.suggestions.map((s) => (s.id === suggestionId ? { ...s, status: action === 'accept' ? 'accepted' : 'rejected' } : s)) } : prev));
      toast({ title: action === 'accept' ? 'Suggestion accepted' : 'Suggestion rejected', variant: 'success' });
    }
  };

  const downloadPackage = () => {
    if (!optimization?.finalPackage) return;
    const p = optimization.finalPackage;
    const m = p.metadata;
    if (!m) return;
    const md = [
      `# ${p.h1 || m.seoTitle}`,
      '',
      `**SEO title:** ${m.seoTitle}`,
      `**Meta description:** ${m.metaDescription}`,
      `**Focus keyphrase:** ${m.focusKeyphrase}`,
      `**Secondary keywords:** ${m.secondaryKeywords.join(', ')}`,
      `**URL slug:** ${m.slug}`,
      `**OG title:** ${m.ogTitle}`,
      `**OG description:** ${m.ogDescription}`,
      `**Final SEO score:** ${p.seoScore}/100`,
      '',
      '---',
      '',
      p.optimizedArticle,
      '',
      '---',
      '',
      '## FAQs',
      ...p.faqs.map((f) => `**${f.question}**\n\n${f.answer}`),
      '',
      '## Image alt suggestions',
      ...p.imageAltSuggestions.map((a) => `- ${a}`),
      '',
      '## Internal link suggestions',
      ...p.internalLinkSuggestions.map((l) => `- [${l.anchor}] → ${l.target} — ${l.reason}`),
      '',
      '## External sources to research',
      ...p.externalSourceSuggestions.map((s) => `- ${s.title} (${s.url}) — ${s.reason}`),
      '',
      '## Remaining issues',
      ...p.remainingIssues.map((i) => `- ${i}`),
    ].join('\n');
    const blob = new Blob([md], { type: 'text/markdown' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = `${m.slug || 'optimized-article'}.md`;
    a.click();
    URL.revokeObjectURL(href);
  };

  const reset = () => {
    setArticleId(null);
    setAnalysis(null);
    setOptimization(null);
    setContent('');
    setFile(null);
    setUrl('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        {articleId && (
          <Button variant="outline" size="sm" onClick={reset}>
            <ArrowLeft className="h-4 w-4" /> New article
          </Button>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold">AI Article Optimizer</h1>
          <p className="text-sm text-muted-foreground">Intent-aware analysis, keyword-to-article workflow, accept/reject suggestions and a final SEO package. The original is always preserved.</p>
        </div>
      </div>

      {!analysis && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Provide the article</CardTitle>
            <CardDescription>Paste text, upload DOCX/PDF/TXT/MD, or fetch an authorized public URL</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Tabs value={mode} onValueChange={(v) => setMode(v as typeof mode)}>
              <TabsList>
                <TabsTrigger value="paste"><ClipboardPaste className="mr-1 h-3.5 w-3.5" /> Paste</TabsTrigger>
                <TabsTrigger value="upload"><FileUp className="mr-1 h-3.5 w-3.5" /> Upload</TabsTrigger>
                <TabsTrigger value="url"><Link2 className="mr-1 h-3.5 w-3.5" /> URL</TabsTrigger>
              </TabsList>
              <TabsContent value="paste">
                <Textarea value={content} onChange={(e) => setContent(e.target.value)} rows={12} placeholder={'# Article title\n\nIntroduction paragraph…\n\n## Section\n\nContent…'} />
              </TabsContent>
              <TabsContent value="upload">
                <div className="rounded-lg border border-dashed p-8 text-center">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".docx,.pdf,.txt,.md"
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                    className="mx-auto block text-sm"
                    aria-label="Article file"
                  />
                  <p className="mt-2 text-xs text-muted-foreground">DOCX, PDF, TXT or Markdown · max 10 MB · validated by magic bytes</p>
                </div>
              </TabsContent>
              <TabsContent value="url">
                <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/blog/article" />
                <p className="mt-2 text-xs text-muted-foreground">Public pages only; robots.txt is respected and the crawler is SSRF-protected.</p>
              </TabsContent>
            </Tabs>

            <div className="grid gap-4 md:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor="title">Proposed title</Label>
                <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Optional" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="topic">Target topic</Label>
                <Input id="topic" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. email marketing" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="focus">Focus keyword</Label>
                <Input id="focus" value={focusKeyword} onChange={(e) => setFocusKeyword(e.target.value)} placeholder="e.g. email marketing software" />
              </div>
              <div className="space-y-1.5">
                <Label>Category</Label>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {['general', 'finance', 'insurance', 'legal', 'saas', 'software', 'real-estate', 'education', 'b2b', 'technology', 'professional'].map((c) => (
                      <SelectItem key={c} value={c}>{c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <Button onClick={runAnalysis} loading={busy === 'create' || busy === 'analyze'}>
              <Wand2 className="h-4 w-4" /> Analyze article
            </Button>
          </CardContent>
        </Card>
      )}

      {busy === 'analyze' && <LoadingCard rows={5} title="Analyzing…" />}

      {analysis && !optimization && (
        <AnalysisPanel
        result={analysis}
        onOptimize={runOptimization}
        improvementModes={improvementModes}
        setImprovementModes={setImprovementModes as React.Dispatch<React.SetStateAction<string[]>>}
        busy={busy === 'optimize'}
      />
      )}

      {optimization && (
        <>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-base">Optimization results</CardTitle>
                <CardDescription>
                  {optimization.aiUsed ? 'GLM-powered optimization — suggestions are AI output, individually acceptable/rejectable' : 'Deterministic optimization (GLM not configured)'}
                </CardDescription>
              </div>
              <Button variant="outline" size="sm" onClick={downloadPackage} disabled={!optimization.finalPackage}>
                <FileDown className="h-4 w-4" /> Final package (Markdown)
              </Button>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="flex flex-col items-center gap-2 rounded-lg border p-4">
                  <ScoreGauge score={optimization.analysis.score} label="Original article score" size={110} />
                </div>
                <div className="flex flex-col items-center gap-2 rounded-lg border p-4">
                  <ScoreGauge score={optimization.reAnalysis?.score ?? optimization.finalPackage?.seoScore ?? optimization.analysis.score} label="Optimized article score" size={110} />
                </div>
              </div>

              {optimization.metadata && (
                <div>
                  <h4 className="mb-2 font-semibold">Metadata</h4>
                  <div className="space-y-2 rounded-md bg-muted/50 p-4 text-sm">
                    <div><span className="text-muted-foreground">SEO title:</span> {optimization.metadata.seoTitle} <Badge variant="secondary">{optimization.metadata.seoTitle.length} chars</Badge></div>
                    <div><span className="text-muted-foreground">Meta description:</span> {optimization.metadata.metaDescription} <Badge variant="secondary">{optimization.metadata.metaDescription.length} chars</Badge></div>
                    <div><span className="text-muted-foreground">Focus keyphrase:</span> {optimization.metadata.focusKeyphrase}</div>
                    <div><span className="text-muted-foreground">Slug:</span> <code>{optimization.metadata.slug}</code></div>
                    <div><span className="text-muted-foreground">Secondary keywords:</span> {optimization.metadata.secondaryKeywords.join(', ') || '—'}</div>
                    <div><span className="text-muted-foreground">OG title:</span> {optimization.metadata.ogTitle}</div>
                    <div><span className="text-muted-foreground">OG description:</span> {optimization.metadata.ogDescription}</div>
                  </div>
                </div>
              )}

              {optimization.suggestions.length > 0 && (
                <div>
                  <h4 className="mb-2 font-semibold">Suggestions — accept or reject individually</h4>
                  <div className="space-y-3">
                    {optimization.suggestions.map((s) => (
                      <div key={s.id} className="rounded-md border p-4">
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <Badge variant="info">{s.mode.replace(/_/g, ' ')}</Badge>
                          <span className="font-medium">{s.label}</span>
                          {s.status !== 'pending' && <Badge variant={s.status === 'accepted' ? 'success' : 'secondary'}>{s.status}</Badge>}
                          <div className="ml-auto flex gap-1">
                            {s.status === 'pending' && optimization.analysisId && (
                              <>
                                <Button variant="ghost" size="icon" title="Accept" onClick={() => void reviewSuggestion(s.id, 'accept')}>
                                  <Check className="h-4 w-4 text-emerald-600" />
                                </Button>
                                <Button variant="ghost" size="icon" title="Reject" onClick={() => void reviewSuggestion(s.id, 'reject')}>
                                  <X className="h-4 w-4 text-red-600" />
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                          <div>
                            <div className="mb-1 text-xs font-semibold text-muted-foreground">Original</div>
                            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-muted/60 p-2 text-xs thin-scrollbar">{s.original.slice(0, 600)}</pre>
                          </div>
                          <div>
                            <div className="mb-1 text-xs font-semibold text-muted-foreground">Suggested</div>
                            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-emerald-50 p-2 text-xs dark:bg-emerald-950/40 thin-scrollbar">{s.suggested.slice(0, 600)}</pre>
                          </div>
                        </div>
                        <p className="mt-2 text-xs text-muted-foreground">{s.rationale}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {optimization.finalPackage && (
                <div>
                  <h4 className="mb-2 font-semibold">Final article package</h4>
                  <div className="space-y-3">
                    <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-md border p-4 text-xs thin-scrollbar">{optimization.finalPackage.optimizedArticle.slice(0, 8000)}</pre>
                    {optimization.finalPackage.faqs.length > 0 && (
                      <div>
                        <div className="mb-1 text-xs font-semibold">FAQs</div>
                        {optimization.finalPackage.faqs.map((f) => (
                          <div key={f.question} className="mb-2 rounded-md border p-3 text-sm">
                            <div className="font-medium">{f.question}</div>
                            <p className="mt-1 text-muted-foreground">{f.answer}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    {optimization.finalPackage.remainingIssues.length > 0 && (
                      <div>
                        <div className="mb-1 text-xs font-semibold">Remaining issues</div>
                        <ul className="list-inside list-disc space-y-1 text-xs text-muted-foreground">
                          {optimization.finalPackage.remainingIssues.slice(0, 10).map((i) => (
                            <li key={i}>{i}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {optimization.notes.length > 0 && (
                <DataNotice>
                  {optimization.notes.map((n) => (
                    <div key={n}>{n}</div>
                  ))}
                </DataNotice>
              )}
            </CardContent>
          </Card>

          <Button variant="outline" size="sm" onClick={() => { setOptimization(null); void runAnalysis(); }}>
            <RefreshCw className="h-4 w-4" /> Re-run analysis
          </Button>
        </>
      )}
    </div>
  );
}

function AnalysisPanel({
  result,
  onOptimize,
  improvementModes,
  setImprovementModes,
  busy,
}: {
  result: AnalysisResult;
  onOptimize: () => void;
  improvementModes: string[];
  setImprovementModes: React.Dispatch<React.SetStateAction<string[]>>;
  busy: boolean;
}) {
  const { analysis } = result;
  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">2. Analysis results</CardTitle>
            <CardDescription>{analysis.methodology.slice(0, 160)}…</CardDescription>
          </div>
          <ScoreGauge score={analysis.score} size={110} label="Article SEO score" />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2 md:grid-cols-2">
            {analysis.categories.map((c) => (
              <div key={c.category} className="rounded-md border px-3 py-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium capitalize">{c.category.replace(/_/g, ' ')}</span>
                  <span className="font-bold">{c.score} <span className="text-xs text-muted-foreground">({Math.round(c.weight * 100)}%)</span></span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{c.explanation}</p>
              </div>
            ))}
          </div>
          {!result.aiAvailable && (
            <DataNotice>
              GLM is not configured: analysis is fully deterministic. Intent classification, metadata generation and structural
              guidance still work; AI rewriting and AI intent refinement require GLM_API_KEY.
            </DataNotice>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Issues ({analysis.issues.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable
            data={analysis.issues}
            rowKey={(i) => i.code}
            searchKeys={(i) => `${i.title} ${i.code}`}
            searchPlaceholder="Search issues…"
            columns={[
              { key: 'severity', header: 'Severity', render: (i) => <Badge variant={i.severity === 'critical' ? 'destructive' : i.severity === 'high' ? 'warning' : 'secondary'}>{i.severity}</Badge> },
              { key: 'title', header: 'Issue', render: (i) => <span className="font-medium">{i.title}</span> },
              { key: 'evidence', header: 'Evidence', render: (i) => <span className="block max-w-[280px] truncate text-xs text-muted-foreground" title={i.evidence}>{i.evidence}</span> },
              { key: 'recommendation', header: 'Fix', render: (i) => <span className="block max-w-[320px] truncate text-xs" title={i.recommendation}>{i.recommendation}</span> },
            ]}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">3. Choose improvement modes and optimize</CardTitle>
          <CardDescription>Relevance takes precedence over commercial value — keywords are never forced into articles.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {IMPROVEMENT_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setImprovementModes((prev) => (prev.includes(m.id) ? prev.filter((x) => x !== m.id) : [...prev, m.id]))}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium ${improvementModes.includes(m.id) ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground'}`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <Button onClick={onOptimize} loading={busy} disabled={busy}>
            <Wand2 className="h-4 w-4" /> Optimize article
          </Button>
        </CardContent>
      </Card>
    </>
  );
}
