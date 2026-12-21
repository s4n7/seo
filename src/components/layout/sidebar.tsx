'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard, SearchCheck, TrendingUp, KeyRound, DollarSign, FileText, CalendarDays,
  FileBarChart, FolderKanban, PlugZap, Settings, PanelLeftClose, PanelLeft,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { ThemeToggle } from './theme-toggle';
import { Button } from '@/components/ui/button';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/audit', label: 'Website SEO Audit', icon: SearchCheck },
  { href: '/opportunities', label: 'SEO Opportunities', icon: TrendingUp },
  { href: '/keywords', label: 'Keyword Research', icon: KeyRound },
  { href: '/monetization', label: 'Monetization', icon: DollarSign },
  { href: '/article-optimizer', label: 'Article Optimizer', icon: FileText },
  { href: '/content-planner', label: 'Content Planner', icon: CalendarDays },
  { href: '/reports', label: 'SEO Reports', icon: FileBarChart },
  { href: '/projects', label: 'Projects / Websites', icon: FolderKanban },
  { href: '/integrations', label: 'API Integrations', icon: PlugZap },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export function Sidebar() {
  const pathname = usePathname();
  const [open, setOpen] = React.useState(true);

  return (
    <aside
      className={cn(
        'sticky top-0 hidden h-screen shrink-0 flex-col border-r bg-card transition-all md:flex',
        open ? 'w-60' : 'w-14'
      )}
    >
      <div className="flex h-14 items-center gap-2 border-b px-3">
        <Link href="/dashboard" className="flex items-center gap-2 overflow-hidden">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <TrendingUp className="h-4 w-4" />
          </div>
          {open && <span className="truncate text-sm font-bold">SEO Intelligence</span>}
        </Link>
        <Button variant="ghost" size="icon" className="ml-auto" onClick={() => setOpen(!open)} aria-label={open ? 'Collapse sidebar' : 'Expand sidebar'}>
          {open ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeft className="h-4 w-4" />}
        </Button>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto p-2 thin-scrollbar" aria-label="Main navigation">
        {NAV_ITEMS.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              title={item.label}
              className={cn(
                'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                active ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                !open && 'justify-center px-2'
              )}
              aria-current={active ? 'page' : undefined}
            >
              <item.icon className="h-4 w-4 shrink-0" />
              {open && <span className="truncate">{item.label}</span>}
            </Link>
          );
        })}
      </nav>

      <div className="border-t p-2">
        <div className={cn('flex items-center', open ? 'justify-between' : 'justify-center')}>
          {open && <span className="px-2 text-xs text-muted-foreground">White-hat only</span>}
          <ThemeToggle />
        </div>
      </div>
    </aside>
  );
}

export function MobileNav() {
  const pathname = usePathname();
  return (
    <div className="sticky top-0 z-40 flex items-center gap-2 overflow-x-auto border-b bg-card px-3 py-2 md:hidden thin-scrollbar">
      <Link href="/dashboard" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <TrendingUp className="h-4 w-4" />
      </Link>
      {NAV_ITEMS.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              'flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium',
              active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
            )}
          >
            <item.icon className="h-3.5 w-3.5" />
            {item.label}
          </Link>
        );
      })}
    </div>
  );
}
