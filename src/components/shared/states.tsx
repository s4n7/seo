import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { LucideIcon } from 'lucide-react';

export function StatCard({
  title,
  value,
  icon: Icon,
  hint,
  accent,
}: {
  title: string;
  value: string | number | null;
  icon: LucideIcon;
  hint?: string;
  accent?: 'default' | 'success' | 'warning' | 'danger' | 'info';
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
      </CardHeader>
      <CardContent>
        <div
          className={cn(
            'text-2xl font-bold',
            accent === 'success' && 'text-emerald-600 dark:text-emerald-400',
            accent === 'warning' && 'text-amber-600 dark:text-amber-400',
            accent === 'danger' && 'text-red-600 dark:text-red-400',
            accent === 'info' && 'text-blue-600 dark:text-blue-400'
          )}
        >
          {value}
        </div>
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export function ScoreGauge({ score, label, size = 120 }: { score: number | null; label?: string; size?: number }) {
  const value = score ?? 0;
  const color = score === null ? '#94a3b8' : value >= 80 ? '#059669' : value >= 60 ? '#d97706' : '#dc2626';
  const radius = size / 2 - 10;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.min(100, Math.max(0, value)) / 100);
  return (
    <div className="flex flex-col items-center gap-1">
      <svg width={size} height={size} role="img" aria-label={`Score ${value} out of 100`}>
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="currentColor" className="text-muted/30" strokeWidth={8} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={8}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
        <text x="50%" y="50%" textAnchor="middle" dy=".35em" className="fill-foreground text-xl font-bold">
          {score === null ? '—' : value}
        </text>
      </svg>
      {label && <span className="text-xs text-muted-foreground">{label}</span>}
    </div>
  );
}

export function LoadingCard({ rows = 3, title }: { rows?: number; title?: string }) {
  return (
    <Card>
      <CardHeader>{title && <CardTitle className="text-base">{title}</CardTitle>}</CardHeader>
      <CardContent className="space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <Skeleton key={i} className="h-4 w-full" style={{ width: `${90 - i * 12}%` }} />
        ))}
      </CardContent>
    </Card>
  );
}

export function EmptyState({ title, description, icon: Icon, action }: { title: string; description: string; icon: LucideIcon; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed p-10 text-center">
      <Icon className="mb-3 h-10 w-10 text-muted-foreground/60" aria-hidden />
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-1 max-w-sm text-xs text-muted-foreground">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
      <span>{message}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="shrink-0 rounded-md px-3 py-1 text-xs font-semibold underline">
          Retry
        </button>
      )}
    </div>
  );
}

export function SourceBadge({ source, ai }: { source: string; ai?: boolean }) {
  if (ai) return <Badge variant="info" title="AI-generated analysis — not a measured metric">AI</Badge>;
  if (source === 'measured' || source === 'provider') return <Badge variant="success" title="Measured by an authorized data provider">Provider</Badge>;
  if (source === 'estimate') return <Badge variant="warning" title="Third-party estimate with retrieval date">Estimate</Badge>;
  if (source === 'ai_suggestion') return <Badge variant="info" title="AI suggestion — no metrics">AI idea</Badge>;
  return <Badge variant="secondary">{source}</Badge>;
}

export function DataNotice({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-md border border-blue-200 bg-blue-50 p-3 text-xs leading-relaxed text-blue-900 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-200">
      {children}
    </p>
  );
}
