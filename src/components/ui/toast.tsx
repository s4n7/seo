'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Minimal toast system (context-based, no dependency).
 * Usage: const { toast } = useToast(); toast({ title: '...', variant: 'success' });
 */

type ToastVariant = 'default' | 'success' | 'error' | 'warning';

interface ToastItem {
  id: number;
  title: string;
  description?: string;
  variant: ToastVariant;
}

const ToastContext = React.createContext<{ toast: (t: Omit<ToastItem, 'id'>) => void } | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = React.useState<ToastItem[]>([]);
  const counter = React.useRef(0);

  const toast = React.useCallback((t: Omit<ToastItem, 'id'>) => {
    const id = ++counter.current;
    setItems((prev) => [...prev, { ...t, id }]);
    setTimeout(() => setItems((prev) => prev.filter((i) => i.id !== id)), 6000);
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="fixed bottom-4 right-4 z-[100] flex w-full max-w-sm flex-col gap-2" role="status" aria-live="polite">
        {items.map((item) => (
          <div
            key={item.id}
            className={cn(
              'rounded-lg border p-4 shadow-lg animate-in data-[state=open]:slide-in-from-bottom-2',
              item.variant === 'success' && 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100',
              item.variant === 'error' && 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100',
              item.variant === 'warning' && 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100',
              item.variant === 'default' && 'bg-background text-foreground'
            )}
          >
            <div className="text-sm font-semibold">{item.title}</div>
            {item.description && <div className="mt-1 text-xs opacity-90">{item.description}</div>}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = React.useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
