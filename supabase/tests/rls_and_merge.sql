-- Manual RLS + merge test. Run in the Supabase SQL editor AFTER at least two different accounts have signed in once
-- (it uses the first two rows of auth.users). Everything runs in one transaction and is rolled back, so no data is kept.
-- Expected: the final line says "ALL CHECKS PASSED". Any failure raises an exception with the name of the check.
begin;
do $$
declare a uuid; b uuid; n int; v boolean; rm text;
begin
  select id into a from auth.users order by created_at limit 1;
  select id into b from auth.users order by created_at offset 1 limit 1;
  if a is null or b is null then raise exception 'need two accounts in auth.users'; end if;

  -- act as user A
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.upsert_progress('[{"item_id":"p:striver:rls-test","done":true,"done_ts":1000,"remark":"mine","remark_ts":1000}]'::jsonb);

  -- 1. older timestamp must not overwrite newer
  perform public.upsert_progress('[{"item_id":"p:striver:rls-test","done":false,"done_ts":500}]'::jsonb);
  select done into v from public.user_progress where item_id = 'p:striver:rls-test';
  if v is not true then raise exception 'CHECK 1 failed: an older edit overwrote a newer one'; end if;

  -- 2. newer timestamp wins, per field (remark untouched)
  perform public.upsert_progress('[{"item_id":"p:striver:rls-test","done":false,"done_ts":2000}]'::jsonb);
  select done into v from public.user_progress where item_id = 'p:striver:rls-test';
  if v is not false then raise exception 'CHECK 2 failed: a newer edit did not win'; end if;
  select remark into rm from public.user_progress where item_id = 'p:striver:rls-test';
  if rm <> 'mine' then raise exception 'CHECK 2b failed: another field was changed'; end if;

  -- 3. user B cannot see user A's rows
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  select count(*) into n from public.user_progress where item_id = 'p:striver:rls-test';
  if n <> 0 then raise exception 'CHECK 3 failed: user B can read user A''s row'; end if;

  -- 4. user B cannot write into A's row (B gets their own row instead)
  perform public.upsert_progress('[{"item_id":"p:striver:rls-test","done":true,"done_ts":9000}]'::jsonb);
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  select done into v from public.user_progress where item_id = 'p:striver:rls-test';
  if v is not false then raise exception 'CHECK 4 failed: user B changed user A''s row'; end if;

  -- 5. anonymous callers are refused
  reset role; set local role anon;
  begin
    perform public.upsert_progress('[]'::jsonb);
    raise exception 'CHECK 5 failed: anon could call upsert_progress';
  exception when insufficient_privilege or others then
    if sqlerrm like 'CHECK 5%' then raise; end if;
  end;
  raise notice 'ALL CHECKS PASSED';
end $$;
rollback;
