-- =============================================================================
-- 0056 tests: one device at a time for every login, not only salesmen.
-- (Since 0074 a Super Admin may use two devices: tested in z3; here he only
-- needs to be signed in for the device_reset checks.)
--   1. Billing, Warehouse, Manager, Super Admin and the CA: first device is
--      taken without asking; a second device is asked; taking over signs the
--      first one out; an ended sign-in cannot take the slot back.
--   2. Signing out frees the slot.
--   3. device_reset: a Manager ends Billing's sign-in but not a Super Admin's;
--      a Super Admin ends a Manager's; Billing ends nobody's.
-- Users from m0 (0001 admin, 0002 manager, 0003 billing, 0004 warehouse) and
-- u5 (00ca CA).
-- =============================================================================
\set ON_ERROR_STOP 1

-- a fresh start for the people tested here (v1 left the manager signed in)
delete from public.device_sessions
 where user_id in ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002',
                   '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000004',
                   '00000000-0000-0000-0000-0000000000ca');

-- ---------- 1. every role is held to one device ----------
\set u '00000000-0000-0000-0000-000000000003'
\ir x1_one_device_step.inc
\set u '00000000-0000-0000-0000-000000000004'
\ir x1_one_device_step.inc
\set u '00000000-0000-0000-0000-000000000002'
\ir x1_one_device_step.inc
-- the Super Admin (two devices since 0074, see z3): signed in on his phone
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claims', json_build_object('session_id', 'phone-00000000-0000-0000-0000-000000000001')::text, false);
set role authenticated;
do $$ begin assert public.device_check('Phone') ->> 'status' = 'ok', 'super admin signed in'; end $$;
reset role;
\set u '00000000-0000-0000-0000-0000000000ca'
\ir x1_one_device_step.inc

create or replace function pg_temp.as_user(p_uid text, p_sid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uid, false);
  perform set_config('request.jwt.claims', json_build_object('session_id', p_sid)::text, false);
end $$;

-- ---------- 2. signing out frees the slot ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000003', 'phone-00000000-0000-0000-0000-000000000003');
set role authenticated;
do $$ begin perform public.device_sign_out(); end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000003', 'laptop-3');
set role authenticated;
do $$ begin assert public.device_check('Laptop') ->> 'status' = 'ok', 'free slot taken without asking'; end $$;
reset role;

-- ---------- 3. who can end whose sign-in ----------
-- Manager: Billing yes, Super Admin no
select pg_temp.as_user('00000000-0000-0000-0000-000000000002', 'phone-00000000-0000-0000-0000-000000000002');
set role authenticated;
do $$ begin
  assert public.device_reset('00000000-0000-0000-0000-000000000003') = 1, 'manager ends billing''s sign-in';
  begin
    perform public.device_reset('00000000-0000-0000-0000-000000000001');
    raise exception 'manager ended the super admin''s sign-in' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
do $$ begin
  assert exists (select 1 from public.device_sessions where user_id = '00000000-0000-0000-0000-000000000001' and ended_at is null),
    'super admin still signed in';
  assert not exists (select 1 from public.device_sessions where user_id = '00000000-0000-0000-0000-000000000003' and ended_at is null),
    'billing signed out';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000003', 'laptop-3');
set role authenticated;
do $$ begin
  assert public.device_check('Laptop') ->> 'status' = 'replaced', 'reset laptop is out';
  begin
    perform public.device_reset('00000000-0000-0000-0000-000000000004');
    raise exception 'billing reset a device' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
-- Super Admin: Manager yes
select pg_temp.as_user('00000000-0000-0000-0000-000000000001', 'phone-00000000-0000-0000-0000-000000000001');
set role authenticated;
do $$ begin
  assert public.device_reset('00000000-0000-0000-0000-000000000002') = 1, 'super admin ends the manager''s sign-in';
end $$;
reset role;

select set_config('request.jwt.claims', '', false);
select set_config('request.jwt.claim.sub', '', false);

\echo 'x1 one device for everyone: all passed'
