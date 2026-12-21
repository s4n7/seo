'use client';

import * as React from 'react';
import { PlugZap, RefreshCw, CheckCircle2, XCircle, CircleDashed, KeyRound, Database, ShieldCheck, RefreshCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { LoadingCard, ErrorState, DataNotice } from '@/components/shared/states';
import { useApi, apiCall } from '@/hooks/use-api';
import { useToast } from '@/components/ui/toast';
import { formatDate } from '@/lib/utils';

interface Integration {
  provider: string;
  label: string;
  configured: boolean;
  status: 'connected' | 'disconnected' | 'error' | 'not_configured';
  lastSyncedAt: string | null;
  lastError: string | null;
  requiresEnv: string[];
  docsHint: string;
  property?: string | null;
  properties?: string[] | null;
  hasStoredCredentials?: boolean;
}

interface IntegrationsData {
  integrations: Integration[];
  security: { encryptionAvailable: boolean; cronConfigured: boolean; appUrlConfigured: boolean };
}

export default function IntegrationsPage() {
  const { toast } = useToast();
  const { data, error, loading, refresh } = useApi<IntegrationsData>('/api/integrations');
  const [testing, setTesting] = React.useState<string | null>(null);
  const [syncStart, setSyncStart] = React.useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 3);
    return d.toISOString().slice(0, 10);
  });
  const [syncEnd, setSyncEnd] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [syncing, setSyncing] = React.useState(false);

  const test = async (provider: string) => {
    setTesting(provider);
    const res = await apiCall<{ ok: boolean; message: string; properties?: string[] }>('/api/integrations', 'POST', { provider });
    setTesting(null);
    if (!res.ok) {
      toast({ title: 'Test failed', description: res.error, variant: 'error' });
      return;
    }
    toast({
      title: res.data?.ok ? `${provider} connected` : `${provider} not ready`,
      description: res.data?.message,
      variant: res.data?.ok ? 'success' : 'warning',
    });
    await refresh();
  };

  const gsc = data?.integrations.find((i) => i.provider === 'search_console');

  const syncGsc = async () => {
    setSyncing(true);
    const res = await apiCall<{ jobId: string; property: string; days: number }>('/api/integrations/gsc/sync', 'POST', {
      startDate: syncStart,
      endDate: syncEnd,
    });
    setSyncing(false);
    if (!res.ok) {
      toast({ title: 'Sync could not start', description: res.error, variant: 'error' });
      return;
    }
    toast({
      title: 'GSC sync queued',
      description: `${res.data?.days} days from ${res.data?.property}. The background worker imports your measured data.`,
      variant: 'success',
    });
  };

  if (loading) return <LoadingCard rows={6} title="Loading integrations…" />;
  if (error) return <ErrorState message={error} onRetry={refresh} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">API Integrations</h1>
        <p className="text-sm text-muted-foreground">
          Every integration is optional — the app stays useful when disconnected and never simulates provider data.
        </p>
      </div>

      <DataNotice>
        <ShieldCheck className="mr-1 inline h-4 w-4" />
        OAuth tokens are stored AES-256-GCM encrypted (needs APP_ENCRYPTION_KEY). API keys live only in server env vars and are never sent to the browser.
        {data && (
          <>
            {' '}
            <strong>Encryption:</strong> {data.security.encryptionAvailable ? 'available' : 'missing'} · <strong>Cron worker:</strong>{' '}
            {data.security.cronConfigured ? 'configured' : 'missing CRON_SECRET'}.
          </>
        )}
      </DataNotice>

      <div className="grid gap-4 lg:grid-cols-2">
        {(data?.integrations ?? []).map((integration) => (
          <Card key={integration.provider}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-2 text-base">
                  {integration.status === 'connected' && <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                  {integration.status === 'error' && <XCircle className="h-4 w-4 text-red-600" />}
                  {(integration.status === 'not_configured' || integration.status === 'disconnected') && <CircleDashed className="h-4 w-4 text-muted-foreground" />}
                  {integration.label}
                </CardTitle>
                <CardDescription className="mt-1.5">{integration.docsHint}</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant={integration.configured ? 'info' : 'secondary'}>
                  {integration.configured ? 'env configured' : 'env missing'}
                </Badge>
                <Badge
                  variant={
                    integration.status === 'connected' ? 'success'
                      : integration.status === 'error' ? 'destructive'
                        : 'secondary'
                  }
                >
                  {integration.status.replace(/_/g, ' ')}
                </Badge>
                {integration.lastSyncedAt && <span className="text-muted-foreground">last sync {formatDate(integration.lastSyncedAt, true)}</span>}
              </div>

              {integration.lastError && (
                <p className="rounded-md bg-red-50 p-2 text-xs text-red-800 dark:bg-red-950 dark:text-red-200">{integration.lastError}</p>
              )}

              <div className="text-xs text-muted-foreground">
                Requires: {integration.requiresEnv.map((e) => (
                  <code key={e} className="mr-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">{e}</code>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => void test(integration.provider)} loading={testing === integration.provider}>
                  <RefreshCw className="h-3.5 w-3.5" /> Test connection
                </Button>

                {integration.provider === 'search_console' && (
                  <>
                    {integration.hasStoredCredentials ? (
                      <Badge variant="success">tokens stored (encrypted)</Badge>
                    ) : integration.configured ? (
                      <a href="/api/integrations/gsc/authorize" className="inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium hover:bg-accent">
                        <PlugZap className="mr-1 h-3.5 w-3.5" /> Authorize
                      </a>
                    ) : null}
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* GSC sync panel */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Database className="h-4 w-4" /> Search Console data sync
          </CardTitle>
          <CardDescription>
            {gsc?.hasStoredCredentials
              ? `Import measured clicks/impressions/CTR/position${gsc.property ? ` for ${gsc.property}` : ''}. Synced per-day so trends work.`
              : 'Authorize Search Console above first.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {gsc?.properties && gsc.properties.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {gsc.properties.slice(0, 8).map((p) => (
                <Badge key={p} variant={p === gsc.property ? 'default' : 'outline'} className="font-mono text-[10px]">{p}</Badge>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="syncstart">From</Label>
              <Input id="syncstart" type="date" value={syncStart} onChange={(e) => setSyncStart(e.target.value)} className="w-40" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="syncend">To</Label>
              <Input id="syncend" type="date" value={syncEnd} onChange={(e) => setSyncEnd(e.target.value)} className="w-40" />
            </div>
            <Button onClick={syncGsc} loading={syncing} disabled={!gsc?.hasStoredCredentials}>
              <KeyRound className="h-4 w-4" /> Sync property data
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <RefreshCcw className="h-4 w-4" /> Background worker
          </CardTitle>
          <CardDescription>
            Jobs run through <code className="rounded bg-muted px-1">/api/cron/worker</code> (Vercel Cron, CRON_SECRET protected). You can also drain the queue manually from Settings.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
