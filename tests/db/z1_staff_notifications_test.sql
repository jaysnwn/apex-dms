-- =============================================================================
-- Notifications for the office (0072). Runs last, on everything the other
-- suites left behind.
--
-- Sachin (salesman 00…05) places a quotation, makes the invoice, collects,
-- checks in and out at a shop, logs an expense and adds a shop: every active
-- Super Admin, Manager and Billing login hears about each, never Sachin himself,
-- never warehouse staff, never another business. The same done by the office
-- notifies nobody. Switched-off kinds are skipped. Admins hear about risky
-- changes by others (not their own), big orders, returns. The scheduled kinds
-- skip a salesman's day off and never repeat.
-- =============================================================================
\set ON_ERROR_STOP 1
create temp table z1 (k text primary key, v text);
grant all on z1 to authenticated;
insert into z1 values ('t0', clock_timestamp()::text);
-- big orders from ₹50,000 (Super Admin's setting, tried below)
-- Sachin's day: a working day with no HR record = Monday–Saturday; the tests
-- below move "today" only through the functions' own date, so make sure the
-- salesman counts as working today by giving him an HR record without weekly offs.
update public.hr_employees set weekly_offs = '{}' where user_id = '00000000-0000-0000-0000-000000000005';
delete from public.hr_holidays where holiday_date = (now() at time zone 'Asia/Kolkata')::date;

-- Office settings: who can set the big-order amount.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$ begin
  begin
    perform public.set_big_order_amount(50000);
    raise exception 'manager set the big-order amount' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
  -- the manager switches off check-outs for himself
  perform public.set_notification_muted('sm_checkout', true);
  perform public.set_notification_muted('sm_checkout', true);   -- twice: kept once
  assert (public.my_notification_settings()->'muted') = '["sm_checkout"]'::jsonb, 'muted once';
  begin
    perform public.set_notification_muted('Bad Kind!', true);
    raise exception 'bad kind accepted' using errcode = 'ZZ999';
  exception when invalid_parameter_value then null;
  end;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$ begin
  perform public.set_big_order_amount(50000);
  assert (public.my_notification_settings()->>'big_order_amount')::numeric = 50000, 'big-order amount saved';
end $$;
reset role;

-- ---------- 1. Sachin in the field ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$
declare v_o uuid; v_p uuid; v_r uuid;
begin
  v_o := public.save_quotation(null, '20000000-0000-0000-0000-000000000002', 0, null,
    '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]'::jsonb);
  insert into z1 values ('order', v_o);
  v_p := public.record_payment('20000000-0000-0000-0000-000000000002', 75, 'cash');
  insert into z1 values ('pay', v_p);
  v_r := gen_random_uuid();
  insert into public.retailers (id, shop_name, mobile, billing_city, salesman_id) values (v_r, 'Z1 New Mobile', '9822777001', 'Rajur', auth.uid());
  insert into z1 values ('shop', v_r);
end $$;
do $$ begin
  insert into z1 values ('inv', public.confirm_order((select v::uuid from z1 where k = 'order'), false, false));
end $$;
do $$ begin
  perform public.visit_check_in(null, (select v::uuid from z1 where k = 'shop'), null, null, null, now(), null);
end $$;
do $$ begin
  perform public.visit_check_out(null, (select v::uuid from z1 where k = 'shop'), null, null, null, 'Owner away, back Monday', null, now(), null);
end $$;
do $$ begin
  perform public.expense_save(null, null, (select id from public.expense_categories where code = 'fuel'), 230, (now() at time zone 'Asia/Kolkata')::date,
    '10000000-0000-0000-0000-000000000001', null, 'Petrol Z1', 'cash', 'employee', null, null, true, null, 'salesman_app');
end $$;
reset role;

do $$
declare
  v_t0 timestamptz := (select v::timestamptz from z1 where k = 't0');
  v_office uuid[] := array(select user_id from public.tenant_members
                            where tenant_id = 'a9e70000-0000-4000-8000-000000000001' and is_active
                              and role in ('super_admin', 'manager', 'billing') order by 1);
  kk text; v_got uuid[];
begin
  assert cardinality(v_office) >= 5, 'fixture: several office logins';
  foreach kk in array array['sm_order', 'sm_invoice', 'sm_payment', 'sm_new_shop', 'sm_checkin', 'sm_expense'] loop
    v_got := array(select user_id from public.notifications where kind = kk and created_at >= v_t0 order by 1);
    assert v_got = v_office, format('%s: every office login once (got %s, want %s)', kk, v_got, v_office);
  end loop;
  -- the manager switched check-outs off
  v_got := array(select user_id from public.notifications where kind = 'sm_checkout' and created_at >= v_t0 order by 1);
  assert v_got = array(select u from unnest(v_office) u where u <> '00000000-0000-0000-0000-000000000002' order by 1),
    format('sm_checkout: all but the manager who switched it off (%s)', v_got);
  assert not exists (select 1 from public.notifications where kind like 'sm\_%' and created_at >= v_t0
                       and user_id in ('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000004',
                                       '00000000-0000-0000-0000-0000000000ca')),
    'never the salesman himself, the warehouse or the CA';
  assert not exists (select 1 from public.notifications where created_at >= v_t0 and tenant_id <> 'a9e70000-0000-4000-8000-000000000001'),
    'no other business hears about it';
  -- what they say
  assert (select title from public.notifications where kind = 'sm_payment' and created_at >= v_t0 limit 1) = '💵 Sachin collected ₹75', 'payment title';
  assert (select url from public.notifications where kind = 'sm_invoice' and created_at >= v_t0 limit 1)
         = '/sales/invoices/' || (select v from z1 where k = 'inv'), 'invoice link';
  assert (select body from public.notifications where kind = 'sm_checkout' and created_at >= v_t0 limit 1) like '% min · no order · Owner away, back Monday',
    format('check-out body: %s', (select body from public.notifications where kind = 'sm_checkout' and created_at >= v_t0 limit 1));
  assert (select title from public.notifications where kind = 'sm_new_shop' and created_at >= v_t0 limit 1) = '🏪 New shop by Sachin: Z1 New Mobile', 'new shop';
  -- below the big-order amount: no big-order notice
  assert not exists (select 1 from public.notifications where kind = 'big_order' and created_at >= v_t0), 'small order is not big';
  -- the invoice was made by the salesman: not a "backdated" notice
  assert not exists (select 1 from public.notifications where kind like 'risky%' and created_at >= v_t0), 'nothing risky yet';
end $$;

-- he hears what the shop owes when he checks in (shop 0002 owes money from the suites before)
do $$ begin
  assert exists (select 1 from public.notifications where kind = 'visit_dues' and user_id = '00000000-0000-0000-0000-000000000005'
                   and created_at >= (select v::timestamptz from z1 where k = 't0'))
      or not exists (select 1 from public.invoice_balances where retailer_id = (select v::uuid from z1 where k = 'shop') and balance > 0),
    'dues told on check-in when the shop owes';
end $$;

-- ---------- 2. The office does the same: nobody is told ----------
insert into z1 values ('t1', clock_timestamp()::text);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
set role authenticated;
do $$ declare v_o uuid; begin
  v_o := public.save_quotation(null, '20000000-0000-0000-0000-000000000002', 0, null,
    '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]'::jsonb);
  insert into z1 values ('order_office', v_o);
  perform public.record_payment('20000000-0000-0000-0000-000000000002', 40, 'cash');
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.notifications where kind like 'sm\_%' and created_at >= (select v::timestamptz from z1 where k = 't1')),
    'office entries notify nobody';
end $$;

-- ---------- 3. Big order, risky changes ----------
insert into z1 values ('t2', clock_timestamp()::text);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$ begin
  insert into z1 values ('order_big', public.save_quotation(null, '20000000-0000-0000-0000-000000000002', 0, null,
    '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":2000}]'::jsonb));
end $$;
reset role;
do $$
declare v_t2 timestamptz := (select v::timestamptz from z1 where k = 't2'); v_total numeric;
begin
  select grand_total into v_total from public.orders where id = (select v::uuid from z1 where k = 'order_big');
  assert v_total >= 50000, format('fixture: the big order is big (%s)', v_total);
  assert (select array_agg(user_id order by user_id) from public.notifications where kind = 'big_order' and created_at >= v_t2)
       = array(select user_id from public.tenant_members where tenant_id = 'a9e70000-0000-4000-8000-000000000001' and is_active
                and role in ('super_admin', 'manager') order by 1),
    'big order: every Super Admin and Manager';
  assert (select tone from public.notifications where kind = 'big_order' and created_at >= v_t2 limit 1) = 'celebrate', 'big order tone';
end $$;

-- the manager cancels Sachin's invoice: the Super Admin and other managers hear, he does not
insert into z1 values ('t3', clock_timestamp()::text);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$ begin
  perform public.cancel_invoice((select v::uuid from z1 where k = 'inv'), 'Z1 wrong shop');
end $$;
reset role;
do $$
declare v_t3 timestamptz := (select v::timestamptz from z1 where k = 't3');
begin
  assert exists (select 1 from public.notifications where kind = 'risky_cancel' and created_at >= v_t3
                   and user_id = '00000000-0000-0000-0000-000000000001' and body like '%Z1 wrong shop%'), 'Super Admin told of the cancel';
  assert not exists (select 1 from public.notifications where kind = 'risky_cancel' and created_at >= v_t3
                       and user_id = '00000000-0000-0000-0000-000000000002'), 'not the manager who did it';
  assert not exists (select 1 from public.notifications where kind = 'risky_cancel' and created_at >= v_t3
                       and user_id = '00000000-0000-0000-0000-000000000003'), 'billing does not get risky changes';
end $$;

-- a payment date moved back by the office
insert into z1 values ('t4', clock_timestamp()::text);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$ begin
  perform public.change_payment_date((select v::uuid from z1 where k = 'pay'), (now() at time zone 'Asia/Kolkata')::date - 1, 'Z1 collected yesterday');
end $$;
reset role;
do $$
declare v_t4 timestamptz := (select v::timestamptz from z1 where k = 't4');
begin
  assert exists (select 1 from public.notifications where kind = 'risky_date' and created_at >= v_t4
                   and user_id = '00000000-0000-0000-0000-000000000002'), 'manager told the Super Admin moved a payment date';
  assert not exists (select 1 from public.notifications where kind = 'risky_date' and created_at >= v_t4
                       and user_id = '00000000-0000-0000-0000-000000000001'), 'not the Super Admin who did it';
end $$;

-- ---------- 4. Scheduled ----------
-- server only
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$ begin
  begin
    perform public.run_notification_slot('summary');
    raise exception 'a user ran the scheduler' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

insert into z1 values ('t5', clock_timestamp()::text);
do $$
declare v_t5 timestamptz := (select v::timestamptz from z1 where k = 't5'); n1 integer; n2 integer; kk text;
begin
  -- every slot runs for every business without error, twice
  foreach kk in array array['office_morning', 'morning', 'no_checkin', 'midday', 'evening', 'expenses', 'evening_close'] loop
    perform public.run_notification_slot(kk);
  end loop;
  select count(*) into n1 from public.notifications where created_at >= v_t5;
  foreach kk in array array['office_morning', 'morning', 'no_checkin', 'midday', 'evening', 'expenses', 'evening_close'] loop
    perform public.run_notification_slot(kk);
  end loop;
  select count(*) into n2 from public.notifications where created_at >= v_t5;
  assert n1 > 0 and n1 = n2, format('each scheduled notice once a day (%s then %s)', n1, n2);
  -- the office morning: collections waiting (Sachin's ₹75 is not verified)
  assert exists (select 1 from public.notifications where kind = 'verify_waiting' and created_at >= v_t5
                   and user_id = '00000000-0000-0000-0000-000000000003'), 'billing: collections to verify';
  assert not exists (select 1 from public.notifications where kind = 'verify_waiting' and created_at >= v_t5
                       and user_id = '00000000-0000-0000-0000-000000000001'), 'not the Super Admin';
  -- the day's summary to the admins
  assert exists (select 1 from public.notifications where kind = 'summary' and created_at >= v_t5
                   and user_id = '00000000-0000-0000-0000-000000000001' and title like '📊 Today: sold %'), 'summary to the Super Admin';
  -- Sachin worked today and logged ₹230 petrol: no expense reminder; his cash is still with him
  assert not exists (select 1 from public.notifications where kind = 'expense_reminder' and created_at >= v_t5
                       and user_id = '00000000-0000-0000-0000-000000000005'), 'no reminder after logging an expense';
  assert exists (select 1 from public.notifications where kind = 'cash_in_hand' and created_at >= v_t5
                   and user_id = '00000000-0000-0000-0000-000000000005'), 'cash still with him';
  -- Sachin checked in today: not on the "not started" list
  assert not exists (select 1 from public.notifications where kind = 'no_checkin' and created_at >= v_t5 and title like '%Sachin%'),
    'Sachin started his day';
end $$;

-- a day off: no salesman reminders for him
insert into z1 values ('t6', clock_timestamp()::text);
update public.hr_employees set weekly_offs = array[extract(dow from (now() at time zone 'Asia/Kolkata')::date)::smallint]
 where user_id = '00000000-0000-0000-0000-000000000005';
delete from public.notifications where user_id = '00000000-0000-0000-0000-000000000005' and kind in ('morning_plan', 'midday_progress', 'evening_push', 'cash_in_hand');
do $$
declare v_t6 timestamptz := (select v::timestamptz from z1 where k = 't6');
begin
  perform public.run_notification_slot('morning');
  perform public.run_notification_slot('midday');
  perform public.run_notification_slot('expenses');
  assert not exists (select 1 from public.notifications where created_at >= v_t6 and user_id = '00000000-0000-0000-0000-000000000005'),
    'no reminders on his weekly off';
  -- the slots above leave the last business they ran for as the current one
  -- (in this transaction); the checks below are Apex's.
  perform set_config('app.tenant_id', 'a9e70000-0000-4000-8000-000000000001', true);
  assert not public.notif_works_on('a9e70000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000005',
                                   (now() at time zone 'Asia/Kolkata')::date), 'weekly off';
  assert not public.notif_works_on('a9e70000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000032', date '2026-12-20'),
    'no HR record: Sunday off';
  assert public.notif_works_on('a9e70000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000032', date '2026-12-21'),
    'no HR record: Monday on';
end $$;
update public.hr_employees set weekly_offs = '{0}' where user_id = '00000000-0000-0000-0000-000000000005';

-- ---------- 5. A target hit reaches the admins ----------
insert into z1 values ('t7', clock_timestamp()::text);
do $$
declare v_t7 timestamptz := (select v::timestamptz from z1 where k = 't7');
begin
  perform public.notify('a9e70000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000005', 'target_sales_day',
    'Today''s sales target hit! 🎯', '₹9,000 sold today against ₹8,000. Keep going!', '/m', 'celebrate', 'z1:target');
  assert exists (select 1 from public.notifications where kind = 'sm_target' and created_at >= v_t7
                   and user_id = '00000000-0000-0000-0000-000000000001' and title = '🎯 Sachin hit today''s sales target'), 'admins hear of a target hit';
  assert not exists (select 1 from public.notifications where kind = 'sm_target' and created_at >= v_t7
                       and user_id = '00000000-0000-0000-0000-000000000003'), 'not billing';
end $$;

-- ---------- 6. Settings are one's own ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
set role authenticated;
do $$ begin
  assert (public.my_notification_settings()->'muted') = '[]'::jsonb, 'billing has nothing switched off';
  assert (select count(*) from public.notification_settings) = 0, 'cannot read the manager''s settings';
  begin
    insert into public.notification_settings (user_id, muted) values (auth.uid(), '{sm_order}');
    raise exception 'wrote settings directly' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- clean up for anything that runs after
update public.company_settings set big_order_amount = null;
select 'z1 staff notifications: all passed';
