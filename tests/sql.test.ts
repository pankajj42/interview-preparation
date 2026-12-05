import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';

/* The real migration file, run on a real Postgres engine (PGlite) with the pieces Supabase provides (auth.users, auth.uid(), the
   anon/authenticated roles, the realtime publication) stubbed. This is what proves Row Level Security and the per-field merge. */
const MIGRATION = fs.readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/20261201000000_preppath_schema.sql'), 'utf8');
const A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222';
const SUPABASE_STUBS = `
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create role anon nologin; create role authenticated nologin;
  grant usage on schema public, auth to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  create publication supabase_realtime;
  insert into auth.users (id, email) values ('${A}', 'a@x.com'), ('${B}', 'b@x.com');
`;
let db: PGlite;
const as = async (uid: string | null, role = 'authenticated') => {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid ?? '']);
  await db.exec(`set role ${role}`);
};
const up = (items: unknown[]) => db.query<{ upsert_progress: number }>('select public.upsert_progress($1::jsonb) as upsert_progress', [JSON.stringify(items)]);
const row = async (id: string) => (await db.query<Record<string, any>>('select * from public.user_progress where item_id = $1', [id])).rows[0];

beforeAll(async () => { db = new PGlite(); await db.exec(SUPABASE_STUBS); await db.exec(MIGRATION); });
afterAll(async () => { await db.close(); });

describe('migration', () => {
  it('can be run again without error (idempotent)', async () => { await db.exec('reset role'); await expect(db.exec(MIGRATION)).resolves.toBeDefined(); });
  it('is registered for Realtime', async () => {
    await db.exec('reset role');
    const r = await db.query("select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'user_progress'");
    expect(r.rows).toHaveLength(1);
  });
  it('upgrades a table made by an earlier version in place, keeping its data', async () => {
    const old = new PGlite();
    await old.exec(SUPABASE_STUBS);
    await old.exec(`create table public.user_progress (user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, item_id text not null, done boolean not null default false, starred boolean not null default false, remark text not null default '', updated_at timestamptz not null default now(), primary key (user_id, item_id));
      insert into public.user_progress (user_id, item_id, done, starred, remark, updated_at) values ('${A}', 'p:ctci:old', true, false, '', '2026-01-01T00:00:00Z');`);
    await old.exec(MIGRATION);
    const r = (await old.query<Record<string, any>>("select * from public.user_progress where item_id = 'p:ctci:old'")).rows[0];
    expect(r.done).toBe(true);
    expect(Number(r.done_ts)).toBe(Date.parse('2026-01-01T00:00:00Z'));   // a real value keeps its time
    expect(Number(r.starred_ts)).toBe(0);                                 // an untouched default gets none, so it can never beat a real edit
    await old.close();
  });
});

describe('upsert_progress: per-field newest-wins', () => {
  it('stores a first write', async () => {
    await as(A);
    const r = await up([{ item_id: 'p:ctci:x', done: true, done_ts: 1000, remark: 'mine', remark_ts: 1000 }]);
    expect(r.rows[0].upsert_progress).toBe(1);
    expect(await row('p:ctci:x')).toMatchObject({ user_id: A, done: true, remark: 'mine', starred: false });
  });
  it('ignores an older edit', async () => {
    await as(A); await up([{ item_id: 'p:ctci:x', done: false, done_ts: 500 }]);
    expect((await row('p:ctci:x')).done).toBe(true);
  });
  it('applies a newer edit to that field only', async () => {
    await as(A); await up([{ item_id: 'p:ctci:x', done: false, done_ts: 2000 }]);
    const r = await row('p:ctci:x');
    expect(r.done).toBe(false); expect(Number(r.done_ts)).toBe(2000); expect(r.remark).toBe('mine'); expect(Number(r.remark_ts)).toBe(1000);
  });
  it('a payload without a field never touches it', async () => {
    await as(A); await up([{ item_id: 'p:ctci:x', starred: true, starred_ts: 3000 }]);
    const r = await row('p:ctci:x'); expect(r.starred).toBe(true); expect(r.remark).toBe('mine'); expect(r.done).toBe(false);
  });
  it('two devices changing different fields both survive', async () => {
    await as(A);
    await up([{ item_id: 'p:ctci:y', done: true, done_ts: 10 }]);
    await up([{ item_id: 'p:ctci:y', remark: 'from the phone', remark_ts: 12 }, { item_id: 'p:ctci:y', done: false, done_ts: 11 }]);
    expect(await row('p:ctci:y')).toMatchObject({ done: false, remark: 'from the phone' });
  });
  it('clamps timestamps more than a day in the future', async () => {
    await as(A); await up([{ item_id: 'p:ctci:far', done: true, done_ts: 32503680000000 }]);
    expect(Number((await row('p:ctci:far')).done_ts)).toBeLessThan(Date.now() + 2 * 86400000);
  });
  it('moves updated_at forward on every change', async () => {
    await as(A); await up([{ item_id: 'p:ctci:t', done: true, done_ts: 1 }]);
    const t1 = (await row('p:ctci:t')).updated_at as Date;
    await new Promise((r) => setTimeout(r, 15));
    await up([{ item_id: 'p:ctci:t', done: false, done_ts: 2 }]);
    expect(((await row('p:ctci:t')).updated_at as Date).getTime()).toBeGreaterThan(t1.getTime());
  });
  it('handles a full batch', async () => {
    await as(A);
    const items = Array.from({ length: 300 }, (_, i) => ({ item_id: `p:bulk:${i}`, done: true, done_ts: 5 }));
    expect((await up(items)).rows[0].upsert_progress).toBe(300);
    expect((await db.query('select count(*)::int as n from public.user_progress where item_id like $1', ['p:bulk:%'])).rows[0]).toEqual({ n: 300 });
  });
});

describe('Row Level Security and permissions', () => {
  it("another user cannot read your rows", async () => {
    await as(B);
    expect((await db.query('select count(*)::int as n from public.user_progress')).rows[0]).toEqual({ n: 0 });
  });
  it('another user writing the same item gets their own row and cannot change yours', async () => {
    await as(B); await up([{ item_id: 'p:ctci:x', done: true, done_ts: 99999 }]);
    expect((await row('p:ctci:x')).user_id).toBe(B);
    await as(A);
    expect((await row('p:ctci:x'))).toMatchObject({ user_id: A, done: false });
  });
  it('a direct update of someone else\'s row changes nothing', async () => {
    await as(B);
    await db.query("update public.user_progress set done = true where user_id = $1", [A]);
    await as(A); expect((await row('p:ctci:x')).done).toBe(false);
  });
  it('signed-out callers (anon) cannot use the function or the table', async () => {
    await as(null, 'anon');
    await expect(up([])).rejects.toThrow(/permission denied/i);
    await expect(db.query('select * from public.user_progress')).resolves.toMatchObject({ rows: [] });   // RLS: no policy for anon, so nothing visible
  });
  it('a token with no user is refused', async () => {
    await as(null, 'authenticated');
    await expect(up([{ item_id: 'p:x', done: true, done_ts: 1 }])).rejects.toThrow(/not signed in/);
  });
  it('rejects a malformed payload', async () => {
    await as(A);
    await expect(db.query("select public.upsert_progress('{}'::jsonb)")).rejects.toThrow(/array/);
    await expect(up(Array.from({ length: 1001 }, (_, i) => ({ item_id: `p:${i}` })))).rejects.toThrow(/at most 1000/);
  });
});
