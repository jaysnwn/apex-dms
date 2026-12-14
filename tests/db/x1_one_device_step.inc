-- Included by x1_one_device_everyone_test.sql once per role, with :u set.
-- First device taken; a second is asked and takes over; the first is out.
select set_config('request.jwt.claim.sub', :'u', false);
select set_config('request.jwt.claims', json_build_object('session_id', 'pc-' || :'u')::text, false);
set role authenticated;
do $$ begin
  assert public.device_check('Office PC') ->> 'status' = 'ok', auth.uid() || ': first device taken';
  assert public.device_check('Office PC') ->> 'status' = 'ok', auth.uid() || ': still ok';
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('session_id', 'phone-' || :'u')::text, false);
set role authenticated;
do $$
declare r jsonb := public.device_check('Phone');
begin
  assert r ->> 'status' = 'other', auth.uid() || ': second device is asked';
  assert r ->> 'device' = 'Office PC', auth.uid() || ': told which device';
  perform public.device_claim('Phone');
  assert public.device_check('Phone') ->> 'status' = 'ok', auth.uid() || ': phone now in use';
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('session_id', 'pc-' || :'u')::text, false);
set role authenticated;
do $$
declare r jsonb := public.device_check('Office PC');
begin
  assert r ->> 'status' = 'replaced', auth.uid() || ': PC signed out';
  assert r ->> 'device' = 'Phone', auth.uid() || ': told where it went';
  begin
    perform public.device_claim('Office PC');
    raise exception '%: an ended sign-in took the slot back', auth.uid() using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
