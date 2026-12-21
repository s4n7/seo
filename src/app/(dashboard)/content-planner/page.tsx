'use client';

import * as React from 'react';
import { Sparkles, Layers, Plus, Trash2, AlertTriangle, CheckCircle2 } from 'lucide-react';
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
import { formatDate } from '@/lib/utils';

interface Cluster {
  id: string;
  name: string;
  pillar_topic: string | null;
  description: string | null;
  keywords: string[];
  generated_by: string;
  created_at: string;
}

interface CalendarItem {
  id: string;
  title: string;
  target_keyword: string | null;
  supporting_keywords: string[];
  status: string;
  cluster_id: string | null;
  assigned_url: string | null;
  due_date: string | null;
  priority: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface PlannerData {
  items: CalendarItem[];
  statuses: string[];
  transitions: Record<string, string[]>;
}

const STATUS_COLORS: Record<string, string> = {
  idea: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
  researching: 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200',
  outline_ready: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200',
  drafting: 'bg-violet-100 text-violet-800 dark:bg-violet-900/50 dark:text-violet-200',
  seo_review: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
  ready_to_publish: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200',
  published: 'bg-green-600 text-white',
  needs_update: 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200',
};

export default function ContentPlannerPage() {
  const { toast } = useToast();
  const clusters = useApi<{ clusters: Cluster[] }>('/api/planner/clusters');
  const calendar = useApi<PlannerData>('/api/planner/calendar');
  const [newTitle, setNewTitle] = React.useState('');
  const [newKeyword, setNewKeyword] = React.useState('');
  const [newDue, setNewDue] = React.useState('');
  const [busy, setBusy] = React.useState<string | null>(null);
  const [warning, setWarning] = React.useState<string | null>(null);

  const generateClusters = async () => {
    setBusy('clusters');
    const res = await apiCall<{ clusters: Cluster[] }>('/api/planner/clusters', 'POST', { useSaved: true });
    setBusy(null);
    if (!res.ok) {
      toast({ title: 'Could not generate clusters', description: res.error, variant: 'error' });
      return;
    }
    toast({ title: `${res.data?.clusters.length ?? 0} topic clusters created`, description: 'Based on your saved keywords; GLM refines when configured.', variant: 'success' });
    await clusters.refresh();
  };

  const generateIdeas = async (cluster: Cluster) => {
    setBusy(`ideas-${cluster.id}`);
    const res = await apiCall<{ ideas: CalendarItem[]; warnings: { keyword: string; risk: string; reason: string }[]; aiUsed: boolean }>('/api/planner/ideas', 'POST', {
      clusterId: cluster.id,
    });
    setBusy(null);
    if (!res.ok) {
      toast({ title: 'Idea generation failed', description: res.error, variant: 'error' });
      return;
    }
    const w = res.data?.warnings ?? [];
    toast({
      title: `${res.data?.ideas.length ?? 0} content ideas added`,
      description: w.length > 0 ? `${w.length} cannibalization warning(s) attached — review before publishing.` : res.data?.aiUsed ? 'AI-generated ideas (labeled).' : 'Deterministic ideas (GLM not configured).',
      variant: w.length > 0 ? 'warning' : 'success',
    });
    await calendar.refresh();
  };

  const checkKeyword = async (keyword: string) => {
    if (keyword.trim().length < 2) return;
    const res = await apiCall<{ warning: { keyword: string; risk: string; reason: string } | null }>('/api/planner/calendar', 'PUT', { keyword });
    if (res.ok) setWarning(res.data?.warning?.reason ?? null);
  };

  const addItem = async () => {
    if (newTitle.trim().length < 3) {
      toast({ title: 'Enter a title', variant: 'warning' });
      return;
    }
    setBusy('add');
    await checkKeyword(newKeyword);
    const res = await apiCall<{ id: string; cannibalizationWarning: unknown }>('/api/planner/calendar', 'POST', {
      title: newTitle,
      targetKeyword: newKeyword || null,
      dueDate: newDue || null,
    });
    setBusy(null);
    if (!res.ok) {
      toast({ title: 'Could not add the item', description: res.error, variant: 'error' });
      return;
    }
    setNewTitle('');
    setNewKeyword('');
    setNewDue('');
    toast({ title: 'Added to the content calendar', variant: 'success' });
    await calendar.refresh();
  };

  const setStatus = async (item: CalendarItem, status: string) => {
    const res = await apiCall(`/api/planner/calendar/${item.id}`, 'PATCH', { status });
    if (res.ok) {
      toast({ title: `Status → ${status.replace(/_/g, ' ')}`, variant: 'success' });
      await calendar.refresh();
    } else {
      toast({ title: 'Invalid transition', description: res.error, variant: 'error' });
    }
  };

  const removeItem = async (id: string) => {
    const res = await apiCall(`/api/planner/calendar/${id}`, 'DELETE');
    if (res.ok) await calendar.refresh();
  };

  const transitions = calendar.data?.transitions ?? {};

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Content Planner</h1>
        <p className="text-sm text-muted-foreground">Topic clusters, content ideas, editorial workflow with status transitions and a cannibalization guard before keyword assignment.</p>
      </div>

      <DataNotice>
        The planner checks for keyword cannibalization <strong>before</strong> assigning a keyword to a new article. It never recommends merging
        pages solely because they share keywords — intent is checked first.
      </DataNotice>

      {clusters.error && <ErrorState message={clusters.error} onRetry={clusters.refresh} />}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">Topic clusters</CardTitle>
            <CardDescription>Generated from your saved keywords</CardDescription>
          </div>
          <Button size="sm" onClick={generateClusters} loading={busy === 'clusters'}>
            <Layers className="h-4 w-4" /> Generate clusters
          </Button>
        </CardHeader>
        <CardContent>
          {clusters.loading ? (
            <LoadingCard rows={3} />
          ) : (clusters.data?.clusters ?? []).length === 0 ? (
            <EmptyState
              title="No clusters yet"
              description="Save keywords from the Keyword Research page, then generate topic clusters here."
              icon={Layers}
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {(clusters.data?.clusters ?? []).map((c) => (
                <div key={c.id} className="rounded-lg border p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{c.name}</div>
                      <div className="text-xs text-muted-foreground">{c.pillar_topic ?? '—'}</div>
                    </div>
                    <Badge variant={c.generated_by === 'ai' ? 'info' : 'secondary'}>{c.generated_by === 'ai' ? 'AI' : 'auto'}</Badge>
                  </div>
                  <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{c.description}</p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {c.keywords.slice(0, 4).map((k) => (
                      <Badge key={k} variant="outline" className="text-[10px]">{k.slice(0, 22)}</Badge>
                    ))}
                    {c.keywords.length > 4 && <Badge variant="outline" className="text-[10px]">+{c.keywords.length - 4}</Badge>}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => void generateIdeas(c)} loading={busy === `ideas-${c.id}`}>
                      <Sparkles className="h-3.5 w-3.5" /> Ideas
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        const res = await apiCall('/api/planner/clusters', 'DELETE', { id: c.id });
                        if (res.ok) await clusters.refresh();
                      }}
                      aria-label="Delete cluster"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add a calendar item</CardTitle>
          <CardDescription>The cannibalization guard runs automatically on the target keyword</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-4">
          <div className="min-w-48 flex-1 space-y-1.5">
            <Label htmlFor="ctitle">Title</Label>
            <Input id="ctitle" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="e.g. Email marketing pricing compared" />
          </div>
          <div className="min-w-44 space-y-1.5">
            <Label htmlFor="ckeyword">Target keyword</Label>
            <Input id="ckeyword" value={newKeyword} onChange={(e) => setNewKeyword(e.target.value)} placeholder="email marketing cost" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cdue">Due date</Label>
            <Input id="cdue" type="date" value={newDue} onChange={(e) => setNewDue(e.target.value)} className="w-40" />
          </div>
          <Button onClick={addItem} loading={busy === 'add'}>
            <Plus className="h-4 w-4" /> Add
          </Button>
        </CardContent>
        {warning && (
          <CardContent>
            <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>{warning}</div>
            </div>
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Editorial calendar ({calendar.data?.items.length ?? 0})</CardTitle>
          <CardDescription>Workflow: idea → researching → outline → drafting → SEO review → ready → published (needs_update loops back)</CardDescription>
        </CardHeader>
        <CardContent>
          {calendar.loading ? (
            <LoadingCard rows={5} />
          ) : (
            <DataTable
              data={calendar.data?.items ?? []}
              rowKey={(i) => i.id}
              searchKeys={(i) => `${i.title} ${i.target_keyword ?? ''} ${i.status}`}
              searchPlaceholder="Search items…"
              columns={[
                { key: 'title', header: 'Title', render: (i) => <span className="font-medium">{i.title}</span>, sortable: true, sortValue: (i) => i.title },
                { key: 'keyword', header: 'Target keyword', render: (i) => i.target_keyword ?? <span className="text-muted-foreground/60">—</span> },
                { key: 'status', header: 'Status', render: (i) => <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_COLORS[i.status] ?? ''}`}>{i.status.replace(/_/g, ' ')}</span> },
                { key: 'due', header: 'Due', render: (i) => (i.due_date ? formatDate(i.due_date) : '—'), sortable: true, sortValue: (i) => i.due_date ?? '' },
                {
                  key: 'notes', header: 'Notes', render: (i) => (i.notes?.includes('⚠') ? <Badge variant="warning" title={i.notes}><AlertTriangle className="mr-1 h-3 w-3" /> cannibalization</Badge> : <span className="block max-w-[180px] truncate text-xs text-muted-foreground">{i.notes ?? '—'}</span>),
                },
                {
                  key: 'actions', header: 'Next step', render: (i) => {
                    const next = transitions[i.status] ?? [];
                    return (
                      <div className="flex items-center gap-1">
                        {next.slice(0, 2).map((s) => (
                          <Button key={s} size="sm" variant="outline" onClick={() => void setStatus(i, s)} title={`Move to ${s}`}>
                            {s.replace(/_/g, ' ')}
                          </Button>
                        ))}
                        <Button size="sm" variant="ghost" onClick={() => void removeItem(i.id)} aria-label="Delete">
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    );
                  },
                },
              ]}
              emptyMessage="No planned content yet. Generate ideas from a cluster or add an item above."
            />
          )}
        </CardContent>
      </Card>

      {(calendar.data?.items ?? []).some((i) => i.status === 'published') && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Published content</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {(calendar.data?.items ?? []).filter((i) => i.status === 'published').map((i) => (
              <div key={i.id} className="flex items-center gap-2 rounded-md border p-2.5 text-sm">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span className="font-medium">{i.title}</span>
                <span className="truncate text-xs text-muted-foreground">{i.assigned_url ?? i.target_keyword}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
