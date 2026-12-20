-- =============================================================================
-- 0074: a Super Admin may be signed in on two devices; everyone else on one.
--   * phone and PC both taken without asking; a third device is asked and
--     lists both; he logs out the one he chooses; the other stays.
--   * without a choice, the least recently used one goes.
--   * a Manager is still held to one device.
-- =============================================================================
\set ON_ERROR_STOP 1
delete from public.device_sessions where user_id in ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');
create or replace function pg_temp.as_user(p_uid text, p_sid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uid, false);
  perform set_config('request.jwt.claims', json_build_object('session_id', p_sid)::text, false);
end $$;
create temp table z3 (k text primary key, v text);
grant all on z3 to authenticated;

-- phone, then PC: both in use
select pg_temp.as_user('00000000-0000-0000-0000-000000000001', 'sa-phone');
set role authenticated;
do $$ begin
  assert public.device_limit() = 2, 'super admin: two devices';
  assert public.device_check('Phone') ->> 'status' = 'ok', 'phone taken';
end $$;
reset role;
select pg_sleep(0.05);
select pg_temp.as_user('00000000-0000-0000-0000-000000000001', 'sa-pc');
set role authenticated;
do $$ begin assert public.device_check('Office PC') ->> 'status' = 'ok', 'PC taken without asking'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000001', 'sa-phone');
set role authenticated;
do $$ begin assert public.device_check('Phone') ->> 'status' = 'ok', 'phone still in use'; end $$;
reset role;

-- a laptop: asked, sees both, logs out the PC
select pg_temp.as_user('00000000-0000-0000-0000-000000000001', 'sa-laptop');
set role authenticated;
do $$
declare r jsonb := public.device_check('Laptop'); v_pc uuid;
begin
  assert r ->> 'status' = 'other', 'third device is asked';
  assert jsonb_array_length(r -> 'devices') = 2 and (r ->> 'limit')::int = 2, format('lists both: %s', r);
  select (e ->> 'id')::uuid into v_pc from jsonb_array_elements(r -> 'devices') e where e ->> 'device' = 'Office PC';
  perform public.device_claim('Laptop', v_pc);
  assert public.device_check('Laptop') ->> 'status' = 'ok', 'laptop in use';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000001', 'sa-pc');
set role authenticated;
do $$ begin assert public.device_check('Office PC') ->> 'status' = 'replaced', 'the chosen PC is out'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000001', 'sa-phone');
set role authenticated;
do $$ begin assert public.device_check('Phone') ->> 'status' = 'ok', 'the phone stays'; end $$;
reset role;

-- no choice: the least recently used goes (the laptop, the phone was just used)
update public.device_sessions set last_seen_at = now() - interval '1 hour' where session_id = 'sa-laptop';
select pg_temp.as_user('00000000-0000-0000-0000-000000000001', 'sa-tablet');
set role authenticated;
do $$ begin
  assert public.device_check('Tablet') ->> 'status' = 'other', 'tablet is asked';
  perform public.device_claim('Tablet');
end $$;
reset role;
do $$ begin
  assert (select array_agg(session_id order by session_id) from public.device_sessions
           where user_id = '00000000-0000-0000-0000-000000000001' and ended_at is null) = array['sa-phone', 'sa-tablet'],
    'phone and tablet in use, laptop out';
end $$;

-- a Manager: still one device
select pg_temp.as_user('00000000-0000-0000-0000-000000000002', 'mg-pc');
set role authenticated;
do $$ begin
  assert public.device_limit() = 1, 'manager: one device';
  assert public.device_check('PC') ->> 'status' = 'ok', 'manager PC';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000002', 'mg-phone');
set role authenticated;
do $$ begin
  assert public.device_check('Phone') ->> 'status' = 'other', 'manager second device asked';
  perform public.device_claim('Phone');
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.device_sessions where user_id = '00000000-0000-0000-0000-000000000002' and ended_at is null) = 1,
    'manager on one device';
end $$;

select set_config('request.jwt.claims', '', false);
select set_config('request.jwt.claim.sub', '', false);
select 'z3 two devices: all passed';
