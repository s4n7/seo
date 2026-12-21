-- 00009: Explicit role grants (idempotent; Supabase already applies similar
-- default privileges, but explicit grants make the schema portable and
-- guarantee the anon/authenticated/service_role roles work anywhere).

grant usage on schema public to anon, authenticated, service_role;

-- Authenticated users: full DML; every table enforces RLS, so access is
-- still strictly scoped to rows the user owns.
grant select, insert, update, delete on all tables in schema public to authenticated;

-- The cron worker uses the service role (bypasses RLS by design).
grant select, insert, update, delete on all tables in schema public to service_role;

-- anon has no direct table access (everything requires an authenticated session).
revoke all on all tables in schema public from anon;

-- Job queue RPC functions: service role only (already revoked in 00001,
-- repeated here defensively).
revoke execute on function public.claim_background_jobs(integer) from public, anon, authenticated;
revoke execute on function public.recover_stale_background_jobs(timestamptz) from public, anon, authenticated;
grant execute on function public.claim_background_jobs(integer) to service_role;
grant execute on function public.recover_stale_background_jobs(timestamptz) to service_role;
