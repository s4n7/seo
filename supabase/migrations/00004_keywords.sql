-- 00004: Keyword intelligence — keyword_research, keywords, keyword_groups.

-- ------------------------------------------------------------------
-- keyword_research (research job / session records)
-- ------------------------------------------------------------------
create table if not exists public.keyword_research (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  seed text not null,
  country text default 'US',
  language text default 'en',
  intent text,
  industry text,
  provider text,
  status text not null default 'pending' check (status in ('pending', 'processing', 'completed', 'failed')),
  keywords_found integer,
  summary jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.keyword_research enable row level security;

create policy "keyword_research_select_own" on public.keyword_research
  for select using (auth.uid() = user_id);
create policy "keyword_research_insert_own" on public.keyword_research
  for insert with check (auth.uid() = user_id);
create policy "keyword_research_update_own" on public.keyword_research
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "keyword_research_delete_own" on public.keyword_research
  for delete using (auth.uid() = user_id);

create index if not exists keyword_research_user_idx on public.keyword_research (user_id, created_at desc);

-- ------------------------------------------------------------------
-- keywords (with full metric provenance: provider, currency, retrieval date;
-- NULL means genuinely unavailable — never 0/fabricated)
-- ------------------------------------------------------------------
create table if not exists public.keywords (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  keyword text not null,
  country text,
  language text,
  intent text check (intent in ('informational', 'commercial', 'transactional', 'navigational', 'unknown') or intent is null),
  category text,
  search_volume integer,
  cpc numeric(12, 4),
  currency text,
  competition numeric(5, 2),
  difficulty numeric(5, 2),
  provider text,
  retrieved_at timestamptz,
  data_source text not null default 'ai_suggestion' check (data_source in ('provider', 'estimate', 'ai_suggestion', 'internal_benchmark')),
  opportunity_score numeric(5, 2) check (opportunity_score between 0 and 100 or opportunity_score is null),
  saved boolean not null default false,
  keyword_group_id uuid,
  cluster_topic text,
  created_at timestamptz not null default now(),
  constraint keywords_user_keyword_country_key unique nulls not distinct (user_id, keyword, country)
);

alter table public.keywords enable row level security;

create policy "keywords_select_own" on public.keywords
  for select using (auth.uid() = user_id);
create policy "keywords_insert_own" on public.keywords
  for insert with check (auth.uid() = user_id);
create policy "keywords_update_own" on public.keywords
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "keywords_delete_own" on public.keywords
  for delete using (auth.uid() = user_id);

create index if not exists keywords_user_saved_idx on public.keywords (user_id, saved, opportunity_score desc nulls last);
create index if not exists keywords_user_cpc_idx on public.keywords (user_id, cpc desc nulls last);
create index if not exists keywords_user_volume_idx on public.keywords (user_id, search_volume desc nulls last);
create index if not exists keywords_group_idx on public.keywords (keyword_group_id);

-- ------------------------------------------------------------------
-- keyword_groups (user-defined keyword collections)
-- ------------------------------------------------------------------
create table if not exists public.keyword_groups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  description text,
  created_at timestamptz not null default now()
);

alter table public.keyword_groups enable row level security;

create policy "keyword_groups_select_own" on public.keyword_groups
  for select using (auth.uid() = user_id);
create policy "keyword_groups_insert_own" on public.keyword_groups
  for insert with check (auth.uid() = user_id);
create policy "keyword_groups_update_own" on public.keyword_groups
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "keyword_groups_delete_own" on public.keyword_groups
  for delete using (auth.uid() = user_id);

-- keyword_group_id is added after the groups table exists.
do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
    where constraint_name = 'keywords_keyword_group_id_fkey' and table_name = 'keywords'
  ) then
    alter table public.keywords
      add constraint keywords_keyword_group_id_fkey
      foreign key (keyword_group_id) references public.keyword_groups (id) on delete set null;
  end if;
end
$$;
