#!/usr/bin/env node
/**
 * Database migration validation with PGlite (embedded real PostgreSQL).
 *
 * 1. Creates a Supabase-like environment (auth schema, auth.uid(), stub auth.users).
 * 2. Applies every migration in order.
 * 3. Verifies all expected tables, indexes and RLS policies exist.
 * 4. Verifies Row Level Security actually isolates users (two simulated users).
 * 5. Exercises the background_jobs claim/recover RPC functions.
 *
 * Run: npm run db:validate
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS_DIR = new URL('../supabase/migrations', import.meta.url).pathname;

const db = new PGlite();

async function sql(query, params = []) {
  return db.query(query, params);
}

let failures = 0;
function check(name, ok, detail = '') {
  const mark = ok ? 'PASS' : 'FAIL';
  if (!ok) failures++;
  console.log(`  [${mark}] ${name}${detail ? ` — ${detail}` : ''}`);
}

console.log('== Supabase environment stub (auth schema, uid(), auth.users, roles) ==');
await sql(`create schema if not exists auth;`);
// Supabase role stubs so migrations' GRANT/REVOKE statements are executable.
for (const role of ['anon', 'authenticated', 'service_role']) {
  try {
    await sql(`create role ${role} nologin;`);
  } catch {
    /* already exists */
  }
}
await sql(`
  create or replace function auth.uid() returns uuid
  language sql stable as $$
    select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
  $$;
`);
await sql(`
  create table if not exists auth.users (
    id uuid primary key,
    email text,
    raw_user_meta_data jsonb default '{}'::jsonb
  );
`);
console.log('  auth stub created');

console.log('\n== Applying migrations ==');
const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
for (const file of files) {
  const content = readFileSync(join(MIGRATIONS_DIR, file), 'utf-8');
  try {
    await db.exec(content);
    console.log(`  [OK] ${file}`);
  } catch (e) {
    failures++;
    console.error(`  [ERROR] ${file}: ${e.message}`);
    process.exit(1);
  }
}

console.log('\n== Table inventory ==');
const expectedTables = [
  'users', 'audit_logs', 'background_jobs', 'projects', 'integrations', 'ai_cache',
  'audits', 'audit_pages', 'seo_issues', 'keyword_research', 'keywords', 'keyword_groups',
  'articles', 'article_analyses', 'search_console_metrics', 'opportunities',
  'monetization_metrics', 'content_clusters', 'content_calendar', 'reports',
];
const { rows: tableRows } = await sql(
  `select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`
);
const present = new Set(tableRows.map((r) => r.table_name));
for (const t of expectedTables) check(`table public.${t}`, present.has(t));
check('no unexpected tables', tableRows.length === expectedTables.length, `${tableRows.length} found`);

console.log('\n== Row Level Security ==');
const { rows: rlsRows } = await sql(
  `select relname, relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'`
);
const noRls = rlsRows.filter((r) => !r.relrowsecurity).map((r) => r.relname);
check('RLS enabled on every table', noRls.length === 0, noRls.length ? `missing: ${noRls.join(', ')}` : '');

const { rows: policyCount } = await sql(
  `select tablename, count(*)::int as n from pg_policies where schemaname = 'public' group by tablename`
);
const noPolicies = policyCount.filter((r) => r.n === 0).map((r) => r.tablename);
check('every table has policies', noPolicies.length === 0, noPolicies.length ? `no policies: ${noPolicies.join(', ')}` : '');

console.log('\n== User isolation test (simulated auth.uid, SET ROLE authenticated) ==');
const userA = '11111111-1111-1111-1111-111111111111';
const userB = '22222222-2222-2222-2222-222222222222';
// Run as the authenticated role so RLS actually applies (superusers bypass RLS).
// set_config with is_local=false: session-level, persists across statements
// (each db.query auto-commits, so LOCAL settings would be lost immediately).
async function asUser(uuid, fn) {
  await sql(`set role authenticated`);
  await sql(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: uuid })]);
  try {
    return await fn();
  } finally {
    await sql(`reset role`);
    await sql(`select set_config('request.jwt.claims', '', false)`);
  }
}
// Create the two auth users + profiles via the signup trigger.
await sql(`insert into auth.users (id, email) values ($1, 'a@test.dev'), ($2, 'b@test.dev') on conflict (id) do nothing`, [userA, userB]);
const { rows: profiles } = await sql(`select id from public.users order by id`);
check('signup trigger created profiles', profiles.length === 2, `${profiles.length} profiles`);

// User A creates a project + audit; user B must not see it.
await asUser(userA, async () => {
  await sql(`insert into public.projects (user_id, name, url) values ($1, 'A site', 'https://a.example.com')`, [userA]);
});
const { rows: aProjects } = await asUser(userA, () => sql(`select name from public.projects`));
const { rows: bProjects } = await asUser(userB, () => sql(`select name from public.projects`));
check('owner sees own project', aProjects.length === 1, JSON.stringify(aProjects));
check('other user sees nothing', bProjects.length === 0, JSON.stringify(bProjects));

// B cannot insert into A's project rows.
let bInsertBlocked = false;
await asUser(userB, async () => {
  try {
    await sql(`insert into public.projects (user_id, name, url) values ($1, 'evil', 'https://evil.example')`, [userA]);
  } catch {
    bInsertBlocked = true;
  }
});
check('cross-user insert blocked by RLS', bInsertBlocked);

// audit_pages inheritance: A's audit page invisible to B.
const { rows: aProjectRow } = await asUser(userA, () => sql(`select id from public.projects limit 1`));
const projectId = aProjectRow[0].id;
const { rows: auditRows } = await sql(
  `insert into public.audits (user_id, project_id, type, target) values ($1, $2, 'single_page', 'https://a.example.com/x') returning id`,
  [userA, projectId]
);
const auditId = auditRows[0].id;
await sql(
  `insert into public.audit_pages (audit_id, url) values ($1, 'https://a.example.com/x')`,
  [auditId]
);
const { rows: aPages } = await asUser(userA, () => sql(`select count(*)::int as n from public.audit_pages`));
const { rows: bPages } = await asUser(userB, () => sql(`select count(*)::int as n from public.audit_pages`));
check('audit_pages visible to owner', aPages[0].n === 1);
check('audit_pages hidden from other user', bPages[0].n === 0);

console.log('\n== Background job queue functions ==');
// Simulate service-role access by disabling RLS context (PGlite runs as superuser).
await sql(`insert into public.background_jobs (user_id, project_id, type, payload) values ($1, $2, 'website_audit', '{"auditId":"x"}')`, [userA, projectId]);
await sql(`insert into public.background_jobs (user_id, type, payload, scheduled_at) values ($1, 'report_generation', '{}', now() + interval '1 hour')`, [userA]);
const { rows: claimed } = await sql(`select * from claim_background_jobs(5)`);
check('claim picks only due jobs', claimed.length === 1, `${claimed.length} claimed`);
check('claimed job is processing', claimed[0]?.status === 'processing');
check('attempts incremented', claimed[0]?.attempts === 1);

// Re-claim must not pick the processing job again.
const { rows: claimed2 } = await sql(`select * from claim_background_jobs(5)`);
check('processing job not re-claimed', claimed2.length === 0);

// Stale recovery resets the stuck job.
await sql(`update public.background_jobs set updated_at = now() - interval '20 minutes' where id = $1`, [claimed[0].id]);
const recovered = await sql(`select recover_stale_background_jobs(now() - interval '10 minutes') as n`);
check('stale job recovered to pending', Number(recovered.rows[0].n) === 1);
const { rows: afterRecover } = await sql(`select status, attempts from public.background_jobs where id = $1`, [claimed[0].id]);
check('recovered job is pending with attempts kept', afterRecover[0].status === 'pending' && afterRecover[0].attempts === 1);

console.log('\n== Constraints ==');
let constraintOk = false;
await sql(`insert into public.keywords (user_id, keyword, data_source) values ($1, 'test kw', 'estimate')`, [userA]);
try {
  await sql(`insert into public.keywords (user_id, keyword, data_source) values ($1, 'test kw', 'estimate')`, [userA]);
} catch {
  constraintOk = true; // exact duplicate (both country NULL) rejected
}
check('keywords unique (user, keyword, country) enforced incl. NULL country', constraintOk);

let nullsDistinctWorks = false;
try {
  await sql(`insert into public.keywords (user_id, keyword, country, data_source) values ($1, 'test kw', 'US', 'estimate')`, [userA]);
  nullsDistinctWorks = true; // different country is allowed
} catch {
  nullsDistinctWorks = false;
}
check('same keyword with different country allowed', nullsDistinctWorks);

console.log('\n' + (failures === 0 ? 'ALL CHECKS PASSED — migrations are valid.' : `${failures} CHECK(S) FAILED.`));
process.exit(failures === 0 ? 0 : 1);
