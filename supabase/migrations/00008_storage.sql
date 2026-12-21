-- 00008: Supabase Storage bucket for original article uploads (optional).
-- Wrapped in a DO block so it is safe to run anywhere (skips gracefully when
-- the storage schema is absent, e.g. in local validation environments).

do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values (
      'article-uploads',
      'article-uploads',
      false,
      10485760, -- 10 MB, matches the app-level limit
      array[
        'application/pdf',
        'text/plain',
        'text/markdown',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ]
    )
    on conflict (id) do nothing;

    -- Only the owner can read/write their uploads.
    create policy "article uploads owner read"
      on storage.objects for select
      using (bucket_id = 'article-uploads' and owner = auth.uid());

    create policy "article uploads owner write"
      on storage.objects for insert
      with check (bucket_id = 'article-uploads' and owner = auth.uid());
  end if;
exception
  when others then
    raise notice 'storage bucket setup skipped: %', sqlerrm;
end
$$;
