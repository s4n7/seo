-- 00002: Projects, integrations, AI response cache.

-- ------------------------------------------------------------------
-- projects (websites monitored by a user)
-- ------------------------------------------------------------------
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  url text not null,
  sitemap_url text,
  default_country text default 'US',
  default_language text default 'en',
  industry text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.projects enable row level security;

create policy "projects_select_own" on public.projects
  for select using (auth.uid() = user_id);
create policy "projects_insert_own" on public.projects
  for insert with check (auth.uid() = user_id);
create policy "projects_update_own" on public.projects
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "projects_delete_own" on public.projects
  for delete using (auth.uid() = user_id);

create index if not exists projects_user_idx on public.projects (user_id, created_at desc);

-- ------------------------------------------------------------------
-- integrations (connection state per provider; OAuth tokens encrypted
-- at the application layer with APP_ENCRYPTION_KEY before storage)
-- ------------------------------------------------------------------
create table if not exists public.integrations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete cascade,
  provider text not null check (provider in ('search_console', 'ga4', 'pagespeed', 'google_ads', 'keyword_provider', 'serp_provider', 'publisher_reporting')),
  status text not null default 'disconnected' check (status in ('connected', 'disconnected', 'error')),
  config jsonb default '{}'::jsonb,
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);

alter table public.integrations enable row level security;

create policy "integrations_select_own" on public.integrations
  for select using (auth.uid() = user_id);
create policy "integrations_insert_own" on public.integrations
  for insert with check (auth.uid() = user_id);
create policy "integrations_update_own" on public.integrations
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "integrations_delete_own" on public.integrations
  for delete using (auth.uid() = user_id);

create index if not exists integrations_user_idx on public.integrations (user_id);

-- ------------------------------------------------------------------
-- ai_cache (per-user AI response cache; never shared between users)
-- ------------------------------------------------------------------
create table if not exists public.ai_cache (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  agent text not null,
  prompt_version text not null,
  input_hash text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  unique (user_id, input_hash)
);

alter table public.ai_cache enable row level security;

create policy "ai_cache_select_own" on public.ai_cache
  for select using (auth.uid() = user_id);
create policy "ai_cache_insert_own" on public.ai_cache
  for insert with check (auth.uid() = user_id);
create policy "ai_cache_update_own" on public.ai_cache
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create index if not exists ai_cache_expires_idx on public.ai_cache (expires_at);
