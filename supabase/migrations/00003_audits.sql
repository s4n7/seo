-- 00003: Audit engine tables — audits, audit_pages, seo_issues.

-- ------------------------------------------------------------------
-- audits
-- ------------------------------------------------------------------
create table if not exists public.audits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  type text not null check (type in ('single_page', 'website', 'sitemap', 'url_list')),
  target text not null,
  status text not null default 'pending' check (status in ('pending', 'processing', 'partially_completed', 'completed', 'failed')),
  options jsonb default '{}'::jsonb,
  overall_score numeric check (overall_score between 0 and 100),
  category_scores jsonb default '{}'::jsonb,
  pages_total integer,
  pages_audited integer,
  summary jsonb default '{}'::jsonb,
  error text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.audits enable row level security;

create policy "audits_select_own" on public.audits
  for select using (auth.uid() = user_id);
create policy "audits_insert_own" on public.audits
  for insert with check (auth.uid() = user_id);
create policy "audits_update_own" on public.audits
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "audits_delete_own" on public.audits
  for delete using (auth.uid() = user_id);

create index if not exists audits_user_created_idx on public.audits (user_id, created_at desc);
create index if not exists audits_project_idx on public.audits (project_id, created_at desc);
create index if not exists audits_status_idx on public.audits (status);

-- ------------------------------------------------------------------
-- audit_pages (ownership inherited through audits)
-- ------------------------------------------------------------------
create table if not exists public.audit_pages (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits (id) on delete cascade,
  url text not null,
  final_url text,
  status_code integer,
  redirect_chain jsonb default '[]'::jsonb,
  robots_allowed boolean,
  indexable boolean,
  title text,
  meta_description text,
  h1 text,
  canonical text,
  word_count integer,
  scores jsonb default '{}'::jsonb,
  psi jsonb default '{}'::jsonb,
  data jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.audit_pages enable row level security;

create policy "audit_pages_select_own" on public.audit_pages
  for select using (
    exists (select 1 from public.audits a where a.id = audit_pages.audit_id and a.user_id = auth.uid())
  );
create policy "audit_pages_delete_own" on public.audit_pages
  for delete using (
    exists (select 1 from public.audits a where a.id = audit_pages.audit_id and a.user_id = auth.uid())
  );
-- No insert/update policies: rows are written by the service-role worker.

create index if not exists audit_pages_audit_idx on public.audit_pages (audit_id);
create index if not exists audit_pages_url_idx on public.audit_pages (audit_id, url);

-- ------------------------------------------------------------------
-- seo_issues (ownership inherited through audits)
-- ------------------------------------------------------------------
create table if not exists public.seo_issues (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits (id) on delete cascade,
  page_id uuid references public.audit_pages (id) on delete cascade,
  category text not null check (category in ('technical', 'on_page', 'content_quality', 'internal_linking', 'performance', 'structured_data')),
  code text not null,
  severity text not null check (severity in ('critical', 'high', 'medium', 'low')),
  priority text not null check (priority in ('P1', 'P2', 'P3')),
  title text not null,
  description text not null,
  evidence text,
  recommendation text,
  example text,
  data_source text not null default 'rules-engine',
  created_at timestamptz not null default now()
);

alter table public.seo_issues enable row level security;

create policy "seo_issues_select_own" on public.seo_issues
  for select using (
    exists (select 1 from public.audits a where a.id = seo_issues.audit_id and a.user_id = auth.uid())
  );
create policy "seo_issues_delete_own" on public.seo_issues
  for delete using (
    exists (select 1 from public.audits a where a.id = seo_issues.audit_id and a.user_id = auth.uid())
  );

create index if not exists seo_issues_audit_severity_idx on public.seo_issues (audit_id, severity, category);
create index if not exists seo_issues_page_idx on public.seo_issues (page_id);
