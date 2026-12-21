'use client';

import * as React from 'react';
import { Plus, Trash2, Pencil, Globe } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { DataTable } from '@/components/shared/data-table';
import { LoadingCard, ErrorState, EmptyState } from '@/components/shared/states';
import { useApi, apiCall } from '@/hooks/use-api';
import { useToast } from '@/components/ui/toast';
import { formatDate } from '@/lib/utils';

interface Project {
  id: string;
  name: string;
  url: string;
  sitemap_url: string | null;
  default_country: string | null;
  default_language: string | null;
  industry: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export default function ProjectsPage() {
  const { toast } = useToast();
  const { data, error, loading, refresh } = useApi<{ projects: Project[] }>('/api/projects');
  const [name, setName] = React.useState('');
  const [url, setUrl] = React.useState('');
  const [sitemapUrl, setSitemapUrl] = React.useState('');
  const [country, setCountry] = React.useState('US');
  const [industry, setIndustry] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [editing, setEditing] = React.useState<Project | null>(null);

  const save = async () => {
    if (name.trim().length < 1 || !url.startsWith('http')) {
      toast({ title: 'Enter a name and a valid URL (http/https)', variant: 'warning' });
      return;
    }
    setBusy(true);
    const res = editing
      ? await apiCall(`/api/projects/${editing.id}`, 'PATCH', { name, url, sitemap_url: sitemapUrl || null, default_country: country, industry: industry || null })
      : await apiCall('/api/projects', 'POST', { name, url, sitemap_url: sitemapUrl || null, default_country: country, industry: industry || null });
    setBusy(false);
    if (!res.ok) {
      toast({ title: 'Save failed', description: res.error, variant: 'error' });
      return;
    }
    toast({ title: editing ? 'Project updated' : 'Project created', variant: 'success' });
    setName('');
    setUrl('');
    setSitemapUrl('');
    setIndustry('');
    setEditing(null);
    await refresh();
  };

  const remove = async (id: string) => {
    const res = await apiCall(`/api/projects/${id}`, 'DELETE');
    if (res.ok) {
      toast({ title: 'Project deleted', variant: 'success' });
      await refresh();
    }
  };

  const startEdit = (p: Project) => {
    setEditing(p);
    setName(p.name);
    setUrl(p.url);
    setSitemapUrl(p.sitemap_url ?? '');
    setCountry(p.default_country ?? 'US');
    setIndustry(p.industry ?? '');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Projects / Websites</h1>
        <p className="text-sm text-muted-foreground">Websites you monitor. Each project keeps its own audits, keywords and reports.</p>
      </div>

      {error && <ErrorState message={error} onRetry={refresh} />}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{editing ? `Edit: ${editing.name}` : 'Add a website'}</CardTitle>
          {editing && <CardDescription>Changes apply to future audits and research runs.</CardDescription>}
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pname">Name</Label>
              <Input id="pname" value={name} onChange={(e) => setName(e.target.value)} placeholder="My blog" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="purl">URL</Label>
              <Input id="purl" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="psitemap">Sitemap URL (optional)</Label>
              <Input id="psitemap" value={sitemapUrl} onChange={(e) => setSitemapUrl(e.target.value)} placeholder="https://example.com/sitemap.xml" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pcountry">Default country</Label>
              <Input id="pcountry" value={country} onChange={(e) => setCountry(e.target.value.slice(0, 2).toUpperCase())} placeholder="US" maxLength={2} className="w-24" />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="pindustry">Industry (optional)</Label>
              <Input id="pindustry" value={industry} onChange={(e) => setIndustry(e.target.value)} placeholder="e.g. saas, finance" />
            </div>
          </div>
          <div className="flex gap-2">
            <Button onClick={save} loading={busy}>
              {editing ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" />} {editing ? 'Save changes' : 'Create project'}
            </Button>
            {editing && (
              <Button variant="outline" onClick={() => { setEditing(null); setName(''); setUrl(''); setSitemapUrl(''); setIndustry(''); }}>
                Cancel
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your websites ({data?.projects.length ?? 0})</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingCard rows={4} />
          ) : (data?.projects ?? []).length === 0 ? (
            <EmptyState title="No projects yet" description="Add your first website above to start auditing." icon={Globe} />
          ) : (
            <DataTable
              data={data?.projects ?? []}
              rowKey={(p) => p.id}
              searchKeys={(p) => `${p.name} ${p.url} ${p.industry ?? ''}`}
              searchPlaceholder="Search projects…"
              columns={[
                { key: 'name', header: 'Name', render: (p) => <span className="font-medium">{p.name}</span>, sortable: true, sortValue: (p) => p.name },
                { key: 'url', header: 'URL', render: (p) => <a href={p.url} target="_blank" rel="noopener noreferrer" className="max-w-[220px] truncate font-mono text-xs text-primary hover:underline">{p.url}</a> },
                { key: 'country', header: 'Country', render: (p) => <Badge variant="outline">{p.default_country ?? '—'}</Badge> },
                { key: 'industry', header: 'Industry', render: (p) => p.industry ?? '—' },
                { key: 'sitemap', header: 'Sitemap', render: (p) => (p.sitemap_url ? <Badge variant="success">set</Badge> : <Badge variant="secondary">auto</Badge>) },
                { key: 'created', header: 'Added', render: (p) => formatDate(p.created_at), sortable: true, sortValue: (p) => p.created_at },
                {
                  key: 'actions', header: '', render: (p) => (
                    <div className="flex gap-1">
                      <Button variant="ghost" size="icon" title="Edit" onClick={() => startEdit(p)}>
                        <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                      <Button variant="ghost" size="icon" title="Delete" onClick={() => void remove(p.id)}>
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
