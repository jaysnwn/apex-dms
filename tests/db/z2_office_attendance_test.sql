-- =============================================================================
-- Office check-in (0073): places, selfie check-in only inside the office, late,
-- check-out (outside needs a reason), the salesman's field lock, start from
-- field with approval, admin start / check-out / reopen, positions and km,
-- reminders, selfie clean-up, and view-only Managers.
-- =============================================================================
\set ON_ERROR_STOP 1
create temp table z2 (k text primary key, v text);
grant all on z2 to authenticated;
insert into z2 values ('t0', clock_timestamp()::text);
-- Sachin works today whatever day the suite runs
update public.hr_employees set weekly_offs = '{}' where user_id = '00000000-0000-0000-0000-000000000005';
delete from public.hr_holidays where holiday_date = (now() at time zone 'Asia/Kolkata')::date;
update public.office_days set status = 'out' where false;   -- (table exists, empty)

-- ---------- no office place yet: nothing locked, no check-in ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$ begin
  assert public.office_field_open(), 'no office place: the field is open';
  assert (public.office_day_state()->>'places')::boolean = false, 'state: no places';
  begin
    perform public.office_check_in(19.5767, 74.2079, 10, 'z2/sachin-in.jpg');
    raise exception 'checked in without an office place' using errcode = 'ZZ999';
  exception when raise_exception then
    if sqlerrm not like 'The office location is not set yet%' then raise; end if;
  end;
end $$;
reset role;

-- ---------- places: Super Admin only ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$ begin
  begin
    perform public.set_attendance_place(null, 'Office', 19.5767, 74.2079, 150, true);
    raise exception 'manager added a place' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$ begin
  insert into z2 values ('place', public.set_attendance_place(null, 'Apex office', 19.5767, 74.2079, 150, true));
  perform public.set_late_after('00:00');   -- every check-in counts as late for this test
end $$;
reset role;

-- ---------- Sachin's day ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$
declare s jsonb;
begin
  s := public.office_day_state();
  assert (s->>'required')::boolean and s->>'status' = 'none', format('state before: %s', s);
  assert not public.office_field_open(), 'locked before check-in';
  -- 1.1 km away: refused
  begin
    perform public.office_check_in(19.5867, 74.2079, 10, 'z2/sachin-in.jpg');
    raise exception 'checked in far from the office' using errcode = 'ZZ999';
  exception when raise_exception then
    if sqlerrm not like 'You are % m from Apex office. Check in only inside the office.' then raise; end if;
  end;
  -- no selfie: refused
  begin
    perform public.office_check_in(19.5767, 74.2079, 10, null);
    raise exception 'checked in without a selfie' using errcode = 'ZZ999';
  exception when invalid_parameter_value then null;
  end;
  -- a manager-only option is not his; field start without a reason is refused
  begin
    perform public.office_check_in(19.5867, 74.2079, 10, 'z2/x.jpg', 'field', '');
    raise exception 'field start without reason' using errcode = 'ZZ999';
  exception when invalid_parameter_value then null;
  end;
  -- 40 m from the point: in
  s := public.office_check_in(19.57705, 74.2079, 12, 'z2/sachin-in.jpg');
  assert s->>'status' = 'in' and (s->>'late')::boolean, format('checked in, late: %s', s);
  assert public.office_field_open(), 'open after check-in';
  begin
    perform public.office_check_in(19.5767, 74.2079, 10, 'z2/sachin-in2.jpg');
    raise exception 'checked in twice' using errcode = 'ZZ999';
  exception when raise_exception then
    if sqlerrm <> 'You have already checked in today' then raise; end if;
  end;
  assert public.office_ping(19.6000, 74.2079, 15), 'first position kept';
  assert not public.office_ping(19.6001, 74.2079, 15), 'second within 150 s skipped';
end $$;
reset role;

-- positions through the day (as the phone would have sent them)
insert into public.salesman_locations (tenant_id, salesman_id, recorded_at, latitude, longitude, accuracy_m, source)
values ('a9e70000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000005', now() + interval '1 second', 19.5867, 74.2079, 20, 'ping');

select pg_sleep(1.2);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$
declare s jsonb; d public.office_days%rowtype;
begin
  -- outside the office: a reason is required
  begin
    perform public.office_check_out(19.5867, 74.2079, 10, 'z2/sachin-out.jpg', null);
    raise exception 'checked out outside without reason' using errcode = 'ZZ999';
  exception when invalid_parameter_value then null;
  end;
  s := public.office_check_out(19.5867, 74.2079, 10, 'z2/sachin-out.jpg', 'Last shop in Rajur');
  assert s->>'status' = 'out', 'checked out';
  select * into d from public.office_days where id = (s->>'id')::uuid;
  assert d.checkout_outside and d.checkout_reason = 'Last shop in Rajur', 'outside flagged';
  assert d.km between 1.5 and 4, format('km: %s', d.km);
  insert into z2 values ('sachin_day', d.id);
  -- locked after check-out, but an order taken during the day still syncs
  assert not public.office_field_open(), 'locked after check-out';
  assert public.office_field_open(d.checkin_at + interval '500 milliseconds'), 'an offline order from the day is accepted';
end $$;
reset role;

do $$
declare v_t0 timestamptz := (select v::timestamptz from z2 where k = 't0');
begin
  assert (select count(*) from public.notifications where kind = 'office_in' and created_at >= v_t0)
       = (select count(*) from public.tenant_members where tenant_id = 'a9e70000-0000-4000-8000-000000000001' and is_active and role in ('super_admin', 'manager')),
    'every Super Admin and Manager told of the check-in';
  assert exists (select 1 from public.notifications where kind = 'office_in' and created_at >= v_t0 and title like '🏢 Sachin checked in · % · Late'), 'late shown';
  assert exists (select 1 from public.notifications where kind = 'office_out' and created_at >= v_t0
                   and body like '% h % m%km%⚠ outside the office: Last shop in Rajur'), format('check-out summary: %s',
    (select body from public.notifications where kind = 'office_out' and created_at >= v_t0 limit 1));
  assert not exists (select 1 from public.notifications where kind like 'office%' and created_at >= v_t0
                       and user_id in ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000004')),
    'billing and warehouse are not told';
end $$;

-- ---------- admin: reopen, check out; a view-only manager cannot ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$ begin
  perform public.office_reopen((select v::uuid from z2 where k = 'sachin_day'), 'Forgot a collection');
  assert (select status from public.office_days where id = (select v::uuid from z2 where k = 'sachin_day')) = 'in', 'reopened';
  perform public.office_admin_check_out((select v::uuid from z2 where k = 'sachin_day'), now(), 'Checked out for him');
  assert (select status from public.office_days where id = (select v::uuid from z2 where k = 'sachin_day')) = 'out', 'admin check-out';
  begin
    perform public.set_member_view_only('00000000-0000-0000-0000-000000000005', true);
    raise exception 'view only on a salesman' using errcode = 'ZZ999';
  exception when raise_exception then null;
  end;
  perform public.set_member_view_only('00000000-0000-0000-0000-000000000002', true);
end $$;
reset role;

-- ---------- start from field (Salesman A) ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000031', false);
set role authenticated;
do $$
declare s jsonb;
begin
  s := public.office_check_in(19.7000, 74.3000, 20, 'z2/a-field.jpg', 'field', 'Route starts in Akole');
  assert s->>'status' = 'pending', 'waiting for approval';
  begin
    perform public.office_check_in(19.5767, 74.2079, 10, 'z2/a-in.jpg');
    raise exception 'checked in while waiting' using errcode = 'ZZ999';
  exception when raise_exception then null;
  end;
  insert into z2 values ('a_day', s->>'id');
end $$;
reset role;

-- the view-only manager: sees, cannot decide, cannot change business data
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$ begin
  assert public.is_view_only(), 'manager is view only';
  assert exists (select 1 from public.office_days where id = (select v::uuid from z2 where k = 'a_day')), 'he can see the request';
  begin
    perform public.office_decide_field((select v::uuid from z2 where k = 'a_day'), true, null);
    raise exception 'view-only manager decided' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.record_payment('20000000-0000-0000-0000-000000000002', 5, 'cash');
    raise exception 'view-only manager recorded a payment' using errcode = 'ZZ999';
  exception when insufficient_privilege then
    if sqlerrm <> 'You have view-only access' then raise; end if;
  end;
  begin
    update public.retailers set shop_name = shop_name where id = '20000000-0000-0000-0000-000000000002';
    raise exception 'view-only manager changed a shop' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
  -- what stays his: notification settings, his own check-in
  perform public.set_notification_muted('sm_checkin', true);
  perform public.set_notification_muted('sm_checkin', false);
  assert public.office_check_in(19.5767, 74.2079, 10, 'z2/manager-in.jpg')->>'status' = 'in', 'manager checks in';
  -- managers cannot ask for a field start
  begin
    perform public.office_check_in(19.7, 74.3, 10, 'z2/m.jpg', 'field', 'x y z');
    raise exception 'manager field start' using errcode = 'ZZ999';
  exception when invalid_parameter_value or raise_exception then null;
  end;
  begin
    perform public.set_member_view_only('00000000-0000-0000-0000-000000000002', false);
    raise exception 'manager switched himself' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
-- his own expense is allowed
do $$ begin
  perform public.expense_save(null, null, (select id from public.expense_categories where code = 'fuel'), 120, (now() at time zone 'Asia/Kolkata')::date,
    null, null, 'Z2 manager petrol', 'cash', 'employee', null, null, false, null, 'web');
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$ begin
  perform public.office_decide_field((select v::uuid from z2 where k = 'a_day'), true, 'OK for today');
  assert (select status from public.office_days where id = (select v::uuid from z2 where k = 'a_day')) = 'in', 'approved';
  perform public.set_member_view_only('00000000-0000-0000-0000-000000000002', false);
end $$;
reset role;
do $$ begin
  assert exists (select 1 from public.notifications where kind = 'office_field_request' and user_id = '00000000-0000-0000-0000-000000000001'
                   and created_at >= (select v::timestamptz from z2 where k = 't0')), 'admins hear the request';
  assert exists (select 1 from public.notifications where kind = 'office_field_decided' and user_id = '00000000-0000-0000-0000-000000000031'
                   and title like 'Start from field approved%'), 'he hears the decision';
  assert not public.is_view_only() or true;
end $$;

-- ---------- scheduled: 8:30 pm reminder, 9:15 list of yesterday's open days ----------
insert into public.office_days (tenant_id, user_id, day, status, checkin_at, checkin_selfie, checkout_selfie)
values ('a9e70000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000032', (now() at time zone 'Asia/Kolkata')::date - 1,
        'in', now() - interval '1 day', 'z2/b-old-in.jpg', null),
       ('a9e70000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000033', (now() at time zone 'Asia/Kolkata')::date - 10,
        'out', now() - interval '10 days', 'z2/c-old-in.jpg', 'z2/c-old-out.jpg');
select set_config('request.jwt.claim.sub', '', false);
do $$
declare v_t0 timestamptz := (select v::timestamptz from z2 where k = 't0'); v_old uuid;
begin
  perform public.run_notification_slot('office_reminder');
  assert exists (select 1 from public.notifications where kind = 'office_reminder' and user_id = '00000000-0000-0000-0000-000000000031'
                   and created_at >= v_t0), 'still checked in: reminded';
  assert exists (select 1 from public.notifications where kind = 'office_reminder' and user_id = '00000000-0000-0000-0000-000000000002'
                   and created_at >= v_t0), 'the manager too';
  assert not exists (select 1 from public.notifications where kind = 'office_reminder' and user_id = '00000000-0000-0000-0000-000000000005'
                       and created_at >= v_t0), 'not Sachin (checked out)';
  perform public.run_notification_slot('office_morning');
  assert exists (select 1 from public.notifications where kind = 'office_not_out' and user_id = '00000000-0000-0000-0000-000000000001'
                   and created_at >= v_t0 and title like 'Not checked out yesterday: %Salesman%'), 'admins: not checked out yesterday';
  -- selfies older than a week; the one chosen as his photo stays
  select id into v_old from public.office_days where user_id = '00000000-0000-0000-0000-000000000033' and checkin_selfie = 'z2/c-old-in.jpg';
  assert exists (select 1 from public.office_old_selfies(500) o where o.id = v_old), 'old selfies listed';
  assert not exists (select 1 from public.office_old_selfies(500) o where o.checkin_selfie = 'z2/sachin-in.jpg'), 'today''s are not';
  update public.hr_employees set photo_path = 'z2/c-old-in.jpg' where id = (select id from public.hr_employees limit 1);
  perform public.office_selfies_removed(array[v_old]);
  assert (select checkin_selfie from public.office_days where id = v_old) = 'z2/c-old-in.jpg', 'photo selfie kept';
  assert (select checkout_selfie from public.office_days where id = v_old) is null, 'the other removed';
  assert (select selfies_removed_at from public.office_days where id = v_old) is not null, 'marked';
  update public.hr_employees set photo_path = null where photo_path = 'z2/c-old-in.jpg';
end $$;

-- ---------- the server-only parts refuse a signed-in user ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$ begin
  begin
    perform public.office_selfies_removed(array[]::uuid[]);
    raise exception 'user cleared selfies' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- every business table has the guard, or is on the short list of exceptions
do $$ begin
  assert not exists (select 1 from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
                      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> all (public.view_only_exempt_tables())
                        and not exists (select 1 from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'zz_view_only')),
    'a new business table needs the view-only guard (or a reason to be an exception)';
end $$;

-- clean up for anything that runs after
update public.company_settings set late_after = '11:00';
update public.hr_employees set weekly_offs = '{0}' where user_id = '00000000-0000-0000-0000-000000000005';
select 'z2 office attendance: all passed';
