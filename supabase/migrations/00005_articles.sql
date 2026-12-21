-- 00005: Article optimizer — articles, article_analyses.

-- ------------------------------------------------------------------
-- articles (original content always preserved; current_content holds the
-- latest accepted optimization)
-- ------------------------------------------------------------------
create table if not exists public.articles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  title text,
  original_content text not null,
  current_content text,
  content_format text not null default 'text' check (content_format in ('text', 'markdown', 'docx', 'pdf', 'txt')),
  source_type text not null default 'paste' check (source_type in ('paste', 'upload', 'url')),
  source_url text,
  focus_keyword text,
  topic text,
  country text,
  language text,
  category text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.articles enable row level security;

create policy "articles_select_own" on public.articles
  for select using (auth.uid() = user_id);
create policy "articles_insert_own" on public.articles
  for insert with check (auth.uid() = user_id);
create policy "articles_update_own" on public.articles
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "articles_delete_own" on public.articles
  for delete using (auth.uid() = user_id);

create index if not exists articles_user_idx on public.articles (user_id, created_at desc);

-- ------------------------------------------------------------------
-- article_analyses (analysis + optimization runs; ownership via articles)
-- ------------------------------------------------------------------
create table if not exists public.article_analyses (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  mode text not null check (mode in ('analysis', 'optimize')),
  seo_score numeric(5, 2) check (seo_score between 0 and 100 or seo_score is null),
  category_scores jsonb default '{}'::jsonb,
  issues jsonb default '[]'::jsonb,
  keywords jsonb default '{}'::jsonb,
  metadata jsonb default '{}'::jsonb,
  optimized_content text,
  suggestions jsonb default '[]'::jsonb,
  ai_used boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.article_analyses enable row level security;

create policy "article_analyses_select_own" on public.article_analyses
  for select using (
    exists (select 1 from public.articles a where a.id = article_analyses.article_id and a.user_id = auth.uid())
  );
create policy "article_analyses_delete_own" on public.article_analyses
  for delete using (
    exists (select 1 from public.articles a where a.id = article_analyses.article_id and a.user_id = auth.uid())
  );

create index if not exists article_analyses_article_idx on public.article_analyses (article_id, created_at desc);
