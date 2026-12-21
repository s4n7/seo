-- 00006: Search Console metrics + opportunities.

-- ------------------------------------------------------------------
-- search_console_metrics (real GSC data only — synced via OAuth)
-- ------------------------------------------------------------------
create table if not exists public.search_console_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete cascade,
  site_url text not null,
  query text,
  page text not null,
  date date not null,
  clicks integer not null default 0,
  impressions integer not null default 0,
  ctr numeric(8, 6),
  position numeric(8, 2),
  device text,
  country text,
  search_appearance text,
  synced_at timestamptz not null default now()
);

alter table public.search_console_metrics enable row level security;

create policy "gsc_metrics_select_own" on public.search_console_metrics
  for select using (auth.uid() = user_id);
create policy "gsc_metrics_delete_own" on public.search_console_metrics
  for delete using (auth.uid() = user_id);

create unique index if not exists gsc_metrics_unique_row
  on public.search_console_metrics (
    user_id, site_url, page, date,
    coalesce(query, ''), coalesce(device, ''), coalesce(country, ''), coalesce(search_appearance, '')
  );
create index if not exists gsc_metrics_user_date_idx on public.search_console_metrics (user_id, date desc);
create index if not exists gsc_metrics_page_idx on public.search_console_metrics (user_id, page);

-- ------------------------------------------------------------------
-- opportunities (detected from GSC data; accept/reject workflow)
-- ------------------------------------------------------------------
create table if not exists public.opportunities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete cascade,
  audit_id uuid references public.audits (id) on delete set null,
  type text not null check (type in (
    'ranking_positions_5_20', 'ranking_positions_3_10', 'low_ctr',
    'declining_impressions', 'declining_clicks', 'high_ctr_low_impressions',
    'multi_keyword_page', 'keyword_gap', 'cannibalization', 'content_expansion'
  )),
  url text not null,
  queries jsonb default '[]'::jsonb,
  evidence jsonb default '{}'::jsonb,
  recommended_action text,
  explanation text,
  opportunity_score numeric(5, 2) check (opportunity_score between 0 and 100 or opportunity_score is null),
  priority text check (priority in ('P1', 'P2', 'P3') or priority is null),
  difficulty text check (difficulty in ('easy', 'medium', 'hard') or difficulty is null),
  confidence numeric(5, 2),
  potential_benefit text check (potential_benefit in ('traffic', 'ctr', 'revenue', 'topical_authority') or potential_benefit is null),
  data_source text not null default 'gsc',
  status text not null default 'open' check (status in ('open', 'accepted', 'rejected', 'done')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.opportunities enable row level security;

create policy "opportunities_select_own" on public.opportunities
  for select using (auth.uid() = user_id);
create policy "opportunities_insert_own" on public.opportunities
  for insert with check (auth.uid() = user_id);
create policy "opportunities_update_own" on public.opportunities
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "opportunities_delete_own" on public.opportunities
  for delete using (auth.uid() = user_id);

create index if not exists opportunities_user_score_idx on public.opportunities (user_id, status, opportunity_score desc nulls last);
create index if not exists opportunities_project_idx on public.opportunities (project_id, created_at desc);
