-- 00007: Monetization metrics, content planner, reports.

-- ------------------------------------------------------------------
-- monetization_metrics (actual vs estimate always distinguished)
-- ------------------------------------------------------------------
create table if not exists public.monetization_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  keyword_id uuid references public.keywords (id) on delete set null,
  metric_type text not null check (metric_type in ('cpc', 'cpm', 'rpm', 'revenue', 'page_views', 'ad_impressions', 'ad_clicks')),
  value numeric(14, 4),
  currency text,
  country text,
  device text,
  ad_unit text,
  source text,
  period_start date,
  period_end date,
  retrieved_at timestamptz,
  is_actual boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.monetization_metrics enable row level security;

create policy "monetization_metrics_select_own" on public.monetization_metrics
  for select using (auth.uid() = user_id);
create policy "monetization_metrics_insert_own" on public.monetization_metrics
  for insert with check (auth.uid() = user_id);
create policy "monetization_metrics_update_own" on public.monetization_metrics
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "monetization_metrics_delete_own" on public.monetization_metrics
  for delete using (auth.uid() = user_id);

create index if not exists monetization_user_type_idx on public.monetization_metrics (user_id, metric_type, created_at desc);
create index if not exists monetization_project_idx on public.monetization_metrics (project_id);

-- ------------------------------------------------------------------
-- content_clusters (topic clusters)
-- ------------------------------------------------------------------
create table if not exists public.content_clusters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  name text not null,
  pillar_topic text,
  description text,
  keywords jsonb default '[]'::jsonb,
  generated_by text not null default 'user' check (generated_by in ('user', 'ai')),
  created_at timestamptz not null default now()
);

alter table public.content_clusters enable row level security;

create policy "content_clusters_select_own" on public.content_clusters
  for select using (auth.uid() = user_id);
create policy "content_clusters_insert_own" on public.content_clusters
  for insert with check (auth.uid() = user_id);
create policy "content_clusters_update_own" on public.content_clusters
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "content_clusters_delete_own" on public.content_clusters
  for delete using (auth.uid() = user_id);

-- ------------------------------------------------------------------
-- content_calendar (editorial workflow)
-- ------------------------------------------------------------------
create table if not exists public.content_calendar (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  cluster_id uuid references public.content_clusters (id) on delete set null,
  title text not null,
  target_keyword text,
  supporting_keywords jsonb default '[]'::jsonb,
  status text not null default 'idea' check (status in (
    'idea', 'researching', 'outline_ready', 'drafting',
    'seo_review', 'ready_to_publish', 'published', 'needs_update'
  )),
  assigned_url text,
  due_date date,
  priority text check (priority in ('P1', 'P2', 'P3') or priority is null),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.content_calendar enable row level security;

create policy "content_calendar_select_own" on public.content_calendar
  for select using (auth.uid() = user_id);
create policy "content_calendar_insert_own" on public.content_calendar
  for insert with check (auth.uid() = user_id);
create policy "content_calendar_update_own" on public.content_calendar
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "content_calendar_delete_own" on public.content_calendar
  for delete using (auth.uid() = user_id);

create index if not exists content_calendar_user_status_idx on public.content_calendar (user_id, status, due_date);
create index if not exists content_calendar_cluster_idx on public.content_calendar (cluster_id);

-- ------------------------------------------------------------------
-- reports (stored payloads with provenance; PDF/CSV/JSON exports)
-- ------------------------------------------------------------------
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  type text not null check (type in ('audit', 'opportunity', 'monetization', 'article')),
  title text not null,
  source_type text,
  source_id uuid,
  payload jsonb not null default '{}'::jsonb,
  data_sources jsonb default '[]'::jsonb,
  unavailable jsonb default '[]'::jsonb,
  period_start date,
  period_end date,
  created_at timestamptz not null default now()
);

alter table public.reports enable row level security;

create policy "reports_select_own" on public.reports
  for select using (auth.uid() = user_id);
create policy "reports_insert_own" on public.reports
  for insert with check (auth.uid() = user_id);
create policy "reports_delete_own" on public.reports
  for delete using (auth.uid() = user_id);

create index if not exists reports_user_type_idx on public.reports (user_id, type, created_at desc);
create index if not exists reports_source_idx on public.reports (source_type, source_id);
