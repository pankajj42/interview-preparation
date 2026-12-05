-- PrepPath: everything the app needs in ONE file. Run it once in the Supabase SQL editor (Dashboard -> SQL Editor -> New query -> paste -> Run).
-- It is safe to run again, and it upgrades the tables created by earlier versions of this project in place (nothing is deleted).
--
-- What it creates
--   public.user_progress   one row per (user, item): done, starred, remark, plus a timestamp for each of the three fields
--   Row Level Security     a signed-in user can only ever read or write their own rows
--   public.upsert_progress merges a batch of changes field by field: the NEWER timestamp wins, so an old offline edit can never
--                          overwrite a newer one (this is what makes two devices and the browser's own copy agree)
--   Realtime               other devices are told about changes straight away

create table if not exists public.user_progress (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  item_id    text        not null check (char_length(item_id) between 1 and 300),
  done       boolean     not null default false,
  starred    boolean     not null default false,
  remark     text        not null default '' check (char_length(remark) <= 200000),
  done_ts    bigint      not null default 0,      -- when each field was last changed, in milliseconds since 1970
  starred_ts bigint      not null default 0,
  remark_ts  bigint      not null default 0,
  updated_at timestamptz not null default now(),  -- set by the server; used by clients to ask "what changed since I last looked?"
  primary key (user_id, item_id)
);

-- upgrade path: tables made by earlier versions have no per-field timestamps
alter table public.user_progress
  add column if not exists done_ts    bigint not null default 0,
  add column if not exists starred_ts bigint not null default 0,
  add column if not exists remark_ts  bigint not null default 0;

-- old rows: give a field the row's updated_at only if it actually holds a value (so untouched defaults never beat a real edit)
update public.user_progress set
  done_ts    = case when done_ts    = 0 and done          then (extract(epoch from updated_at) * 1000)::bigint else done_ts    end,
  starred_ts = case when starred_ts = 0 and starred       then (extract(epoch from updated_at) * 1000)::bigint else starred_ts end,
  remark_ts  = case when remark_ts  = 0 and remark <> ''  then (extract(epoch from updated_at) * 1000)::bigint else remark_ts  end
where (done_ts = 0 and done) or (starred_ts = 0 and starred) or (remark_ts = 0 and remark <> '');

create index if not exists user_progress_user_updated_idx on public.user_progress (user_id, updated_at);

alter table public.user_progress enable row level security;
drop policy if exists "progress: read own"   on public.user_progress;
drop policy if exists "progress: insert own" on public.user_progress;
drop policy if exists "progress: update own" on public.user_progress;
drop policy if exists "progress: delete own" on public.user_progress;
create policy "progress: read own"   on public.user_progress for select to authenticated using (auth.uid() = user_id);
create policy "progress: insert own" on public.user_progress for insert to authenticated with check (auth.uid() = user_id);
create policy "progress: update own" on public.user_progress for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "progress: delete own" on public.user_progress for delete to authenticated using (auth.uid() = user_id);

-- keep updated_at honest, whatever the client sends
create or replace function public.touch_user_progress() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists user_progress_touch on public.user_progress;
create trigger user_progress_touch before insert or update on public.user_progress
  for each row execute function public.touch_user_progress();

-- upsert_progress(items): items is a JSON array of {item_id, done?, done_ts?, starred?, starred_ts?, remark?, remark_ts?}.
-- For every field that is present, the value is applied only if its timestamp is newer than the stored one.
-- Timestamps more than a day ahead of the server clock are clamped, so a wrong device clock cannot win every future conflict.
-- security invoker: Row Level Security applies and auth.uid() is always the caller. Returns how many items were processed.
create or replace function public.upsert_progress(items jsonb) returns integer
language plpgsql security invoker set search_path = public as $$
declare
  r jsonb; n integer := 0;
  uid uuid := auth.uid();
  cap bigint := (extract(epoch from now()) * 1000)::bigint + 86400000;
  dts bigint; sts bigint; rts bigint;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) > 1000 then
    raise exception 'payload must be an array of at most 1000 items' using errcode = '22023';
  end if;
  for r in select value from jsonb_array_elements(items) loop
    continue when r->>'item_id' is null;
    dts := least(coalesce((r->>'done_ts')::bigint, 0), cap);
    sts := least(coalesce((r->>'starred_ts')::bigint, 0), cap);
    rts := least(coalesce((r->>'remark_ts')::bigint, 0), cap);
    insert into public.user_progress (user_id, item_id) values (uid, r->>'item_id') on conflict (user_id, item_id) do nothing;
    update public.user_progress p set
      done       = case when r ? 'done'    and dts > p.done_ts    then (r->>'done')::boolean    else p.done    end,
      done_ts    = case when r ? 'done'    and dts > p.done_ts    then dts                      else p.done_ts end,
      starred    = case when r ? 'starred' and sts > p.starred_ts then (r->>'starred')::boolean else p.starred end,
      starred_ts = case when r ? 'starred' and sts > p.starred_ts then sts                      else p.starred_ts end,
      remark     = case when r ? 'remark'  and rts > p.remark_ts  then (r->>'remark')::text     else p.remark  end,
      remark_ts  = case when r ? 'remark'  and rts > p.remark_ts  then rts                      else p.remark_ts end
    where p.user_id = uid and p.item_id = r->>'item_id';
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.upsert_progress(jsonb) from public, anon;
grant execute on function public.upsert_progress(jsonb) to authenticated;

-- live updates between your devices (Realtime). Safe to re-run.
do $$
begin
  alter publication supabase_realtime add table public.user_progress;
exception when duplicate_object then null;
end $$;

-- make the new function visible to the API straight away
notify pgrst, 'reload schema';
