-- 00001: Core foundation — user profiles, audit logs, background jobs.
-- All timestamps are timestamptz with timezone. RLS enforces user isolation.

-- Extensions (idempotent; pgcrypto optional — gen_random_uuid() is core since PG13)
do $$
begin
  create extension if not exists "pgcrypto";
exception
  when others then
    raise notice 'pgcrypto unavailable; gen_random_uuid() is core since PostgreSQL 13';
end
$$;

-- ------------------------------------------------------------------
-- users (profiles linked 1:1 to auth.users; managed by Supabase Auth)
-- ------------------------------------------------------------------
create table if not exists public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  display_name text,
  default_country text default 'US',
  default_language text default 'en',
  timezone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.users enable row level security;

create policy "users_select_own" on public.users
  for select using (auth.uid() = id);
create policy "users_update_own" on public.users
  for update using (auth.uid() = id) with check (auth.uid() = id);
create policy "users_insert_own" on public.users
  for insert with check (auth.uid() = id);

-- Auto-create profile on signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.users (id, email, display_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(coalesce(new.email, ''), '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ------------------------------------------------------------------
-- audit_logs (security audit trail; also powers DB-backed rate limits)
-- ------------------------------------------------------------------
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  action text not null,
  resource_type text,
  resource_id text,
  ip text,
  user_agent text,
  metadata jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.audit_logs enable row level security;

create policy "audit_logs_select_own" on public.audit_logs
  for select using (auth.uid() = user_id);
create policy "audit_logs_insert_own" on public.audit_logs
  for insert with check (auth.uid() = user_id);

create index if not exists audit_logs_user_action_created_idx
  on public.audit_logs (user_id, action, created_at desc);
create index if not exists audit_logs_created_idx
  on public.audit_logs (created_at desc);

-- ------------------------------------------------------------------
-- background_jobs (persistent queue processed by the cron worker)
-- ------------------------------------------------------------------
create table if not exists public.background_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid,
  type text not null check (type in ('website_audit', 'keyword_research', 'article_processing', 'report_generation', 'gsc_sync', 'serp_analysis')),
  status text not null default 'pending' check (status in ('pending', 'processing', 'partially_completed', 'completed', 'failed')),
  payload jsonb default '{}'::jsonb,
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  progress integer not null default 0,
  progress_total integer,
  result jsonb default '{}'::jsonb,
  error text,
  scheduled_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.background_jobs enable row level security;

create policy "jobs_select_own" on public.background_jobs
  for select using (auth.uid() = user_id);
create policy "jobs_insert_own" on public.background_jobs
  for insert with check (auth.uid() = user_id);
create policy "jobs_update_own" on public.background_jobs
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create index if not exists background_jobs_status_scheduled_idx
  on public.background_jobs (status, scheduled_at);
create index if not exists background_jobs_user_idx
  on public.background_jobs (user_id, created_at desc);

-- Atomic job claiming (FOR UPDATE SKIP LOCKED). Executed by the
-- service-role worker only.
create or replace function public.claim_background_jobs(p_limit integer default 1)
returns setof public.background_jobs
language sql
security definer
set search_path = public
as $$
  with claimed as (
    select id from public.background_jobs
    where status = 'pending' and scheduled_at <= now()
    order by scheduled_at asc
    limit greatest(1, least(p_limit, 25))
    for update skip locked
  )
  update public.background_jobs j
  set status = 'processing',
      attempts = j.attempts + 1,
      started_at = now(),
      updated_at = now()
  from claimed c
  where j.id = c.id
  returning j.*;
$$;

-- Recovery: reset jobs stuck in processing (crashed workers, timeouts).
create or replace function public.recover_stale_background_jobs(p_cutoff timestamptz)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  recovered integer := 0;
begin
  update public.background_jobs
  set status = 'pending', updated_at = now(), error = coalesce(error, 'recovered: worker timeout')
  where status = 'processing' and updated_at < p_cutoff and attempts < max_attempts;
  get diagnostics recovered = row_count;

  update public.background_jobs
  set status = 'failed', updated_at = now(), completed_at = now(), error = coalesce(error, 'failed: worker timeout after max attempts')
  where status = 'processing' and updated_at < p_cutoff and attempts >= max_attempts;

  return recovered;
end;
$$;

revoke execute on function public.claim_background_jobs(integer) from public, anon, authenticated;
revoke execute on function public.recover_stale_background_jobs(timestamptz) from public, anon, authenticated;
grant execute on function public.claim_background_jobs(integer) to service_role;
grant execute on function public.recover_stale_background_jobs(timestamptz) to service_role;
