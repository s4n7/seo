'use client';

import * as React from 'react';
import { User, Save, RefreshCcw, Bot, Database, LogIn } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { LoadingCard, ErrorState, DataNotice } from '@/components/shared/states';
import { useApi, apiCall } from '@/hooks/use-api';
import { useToast } from '@/components/ui/toast';
import { DataTable } from '@/components/shared/data-table';
import { ThemeToggle } from '@/components/layout/theme-toggle';

interface SettingsData {
  profile: { display_name: string | null; default_country: string | null; default_language: string | null; timezone: string | null } | null;
  email: string | null;
  usage: { aiCachedCalls: number; jobs: number; auditLogEntries: number };
  integrations: { provider: string; label: string; configured: boolean; status: string }[];
  security: { encryptionAvailable: boolean; cronConfigured: boolean; appUrlConfigured: boolean };
  glmConfigured: boolean;
}

interface JobRow {
  id: string;
  type: string;
  status: string;
  progress: number;
  progress_total: number | null;
  attempts: number;
  max_attempts: number;
  error: string | null;
  scheduled_at: string;
  created_at: string;
}

export default function SettingsPage() {
  const { toast } = useToast();
  const settings = useApi<SettingsData>('/api/settings');
  const jobs = useApi<{ jobs: JobRow[] }>('/api/jobs', { pollMs: 8000 });
  const [displayName, setDisplayName] = React.useState('');
  const [country, setCountry] = React.useState('US');
  const [language, setLanguage] = React.useState('en');
  const [busy, setBusy] = React.useState(false);
  const [draining, setDraining] = React.useState(false);

  React.useEffect(() => {
    if (settings.data?.profile) {
      setDisplayName(settings.data.profile.display_name ?? '');
      setCountry(settings.data.profile.default_country ?? 'US');
      setLanguage(settings.data.profile.default_language ?? 'en');
    }
  }, [settings.data]);

  const save = async () => {
    setBusy(true);
    const res = await apiCall('/api/settings', 'PATCH', {
      displayName: displayName || null,
      defaultCountry: country.slice(0, 2).toUpperCase(),
      defaultLanguage: language.slice(0, 10),
    });
    setBusy(false);
    if (res.ok) {
      toast({ title: 'Settings saved', variant: 'success' });
      await settings.refresh();
    } else {
      toast({ title: 'Save failed', description: res.error, variant: 'error' });
    }
  };

  const drainQueue = async () => {
    setDraining(true);
    const res = await apiCall<{ summary: { claimed: number; completed: number; failed: number } }>('/api/settings', 'POST');
    setDraining(false);
    if (res.ok) {
      toast({
        title: 'Worker run complete',
        description: `Claimed ${res.data?.summary.claimed ?? 0} · completed ${res.data?.summary.completed ?? 0} · failed ${res.data?.summary.failed ?? 0}`,
        variant: 'success',
      });
      await jobs.refresh();
    } else {
      toast({ title: 'Worker not runnable', description: res.error, variant: 'warning' });
    }
  };

  if (settings.loading) return <LoadingCard rows={5} title="Loading settings…" />;
  if (settings.error) return <ErrorState message={settings.error} onRetry={settings.refresh} />;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Settings</h1>
          <p className="text-sm text-muted-foreground">Profile defaults, appearance, usage and the background queue.</p>
        </div>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          Theme <ThemeToggle />
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <User className="h-4 w-4" /> Profile
          </CardTitle>
          <CardDescription>Signed in as {settings.data?.email ?? 'unknown'}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="dname">Display name</Label>
              <Input id="dname" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Your name" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dcountry">Default country</Label>
              <Input id="dcountry" value={country} onChange={(e) => setCountry(e.target.value.slice(0, 2).toUpperCase())} maxLength={2} placeholder="US" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dlang">Default language</Label>
              <Input id="dlang" value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="en" maxLength={10} />
            </div>
          </div>
          <Button onClick={save} loading={busy}>
            <Save className="h-4 w-4" /> Save settings
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Bot className="h-4 w-4" /> AI &amp; usage
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span>GLM engine:</span>
            <Badge variant={settings.data?.glmConfigured ? 'success' : 'warning'}>
              {settings.data?.glmConfigured ? 'configured (GLM_API_KEY set)' : 'not configured — deterministic mode only'}
            </Badge>
          </div>
          <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
            <span className="rounded-md border px-2 py-1">Cached AI calls: {settings.data?.usage.aiCachedCalls ?? 0}</span>
            <span className="rounded-md border px-2 py-1">Background jobs: {settings.data?.usage.jobs ?? 0}</span>
            <span className="rounded-md border px-2 py-1">Audit log entries: {settings.data?.usage.auditLogEntries ?? 0}</span>
          </div>
          <DataNotice>
            <LogIn className="mr-1 inline h-3.5 w-3.5" />
            Integration connection states:{' '}
            {(settings.data?.integrations ?? []).map((i) => `${i.label}: ${i.configured ? i.status : 'not configured'}`).join(' · ')}
          </DataNotice>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Database className="h-4 w-4" /> Background queue
            </CardTitle>
            <CardDescription>Persistent jobs processed by the cron worker (audits, syncs, reports).</CardDescription>
          </div>
          <Button size="sm" onClick={drainQueue} loading={draining}>
            <RefreshCcw className="h-3.5 w-3.5" /> Run pending jobs now
          </Button>
        </CardHeader>
        <CardContent>
          <DataTable
            data={jobs.data?.jobs ?? []}
            rowKey={(j) => j.id}
            searchKeys={(j) => `${j.type} ${j.status}`}
            searchPlaceholder="Search jobs…"
            columns={[
              { key: 'type', header: 'Type', render: (j) => <span className="font-medium">{j.type.replace(/_/g, ' ')}</span> },
              { key: 'status', header: 'Status', render: (j) => <Badge variant={j.status === 'completed' ? 'success' : j.status === 'failed' ? 'destructive' : j.status === 'processing' ? 'info' : 'secondary'}>{j.status.replace(/_/g, ' ')}</Badge> },
              { key: 'progress', header: 'Progress', render: (j) => `${j.progress}${j.progress_total ? `/${j.progress_total}` : '%'}` },
              { key: 'attempts', header: 'Attempts', render: (j) => `${j.attempts}/${j.max_attempts}` },
              { key: 'error', header: 'Error', render: (j) => <span className="block max-w-[260px] truncate text-xs text-muted-foreground" title={j.error ?? ''}>{j.error ?? '—'}</span> },
              { key: 'created', header: 'Created', render: (j) => new Date(j.created_at).toLocaleString() },
            ]}
            emptyMessage="No jobs yet. Queue is empty."
          />
        </CardContent>
      </Card>
    </div>
  );
}
