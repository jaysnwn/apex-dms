-- =============================================================================
-- Salesman app v2 (0049)
--
--   1. a salesman sees every shop, collects from a shop off his route and can
--      make an unplanned visit there
--   2. he turns his own quotation into an invoice; never someone else's, never
--      with the switch off, never past stock / credit limit / on-hold
--   3. daily / weekly / monthly progress; daily target from the month or set
--   4. notifications: target hit, office invoiced his order, collection verified;
--      read marks; nobody reads another person's notifications
--   5. one phone at a time: check, claim, the old phone is "replaced", reset
-- Uses Om Electronics (Sunil's shop, not on Sachin's route) and the Power Bank.
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '', false);

create temp table v1 (k text primary key, v uuid);
-- a second salesman of our own (Sunil was made a manager in m0)
insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'sales-v1@apex.test', '{"role":"salesman"}', '{"full_name":"Vikas Sales"}');
grant all on v1 to authenticated;

-- Sachin's target this month: daily sales 500, daily collection 50 set by the manager
insert into public.targets (salesman_id, period_start, period_end, sales_target, collection_target, daily_sales_target, daily_collection_target)
values ('00000000-0000-0000-0000-000000000005', date_trunc('month', current_date)::date,
        (date_trunc('month', current_date) + interval '1 month' - interval '1 day')::date, 260000, 26000, 500, 50);
delete from public.notifications where user_id = '00000000-0000-0000-0000-000000000005';
-- earlier suites leave Sachin on one brand; he sells CONQRETE here
insert into public.profile_brands (user_id, brand_id)
select '00000000-0000-0000-0000-000000000005', b.id from public.brands b where b.id = (select brand_id from public.products where id = '30000000-0000-0000-0000-000000000001')
   and not exists (select 1 from public.profile_brands x where x.user_id = '00000000-0000-0000-0000-000000000005' and x.brand_id = b.id);

-- a personal customer (friend / family), even one assigned to Sachin: never shown to a salesman
insert into public.retailers (id, code, shop_name, owner_name, mobile, billing_address, billing_city, billing_state_code, credit_days, salesman_id, is_personal)
values ('20000000-0000-0000-0000-0000000000f1', 'V1-PERS', 'Cousin Ramesh', 'Ramesh', '9822000999', 'Home', 'Sangamner', '27', 0, '00000000-0000-0000-0000-000000000005', true);

-- ---------- 1. every shop; collect and visit off the route ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$
declare v_p uuid;
begin
  assert (select count(*) from public.retailers) = (select count(*) from public.retailers r where public.can_see_retailer(r.id)), 'every row passes';
  begin
    perform public.record_payment('20000000-0000-0000-0000-0000000000f1', 10, 'cash');
    raise exception 'collected from a personal customer' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
  assert exists (select 1 from public.retailers where id = '20000000-0000-0000-0000-000000000002'), 'Sachin sees Sunil''s shop';
  assert not exists (select 1 from public.retailers where is_personal), 'personal customers stay hidden from a salesman';
  v_p := public.record_payment('20000000-0000-0000-0000-000000000002', 60, 'cash');
  insert into v1 values ('pay', v_p);
  assert (select collected_by from public.payments where id = v_p) = auth.uid(), 'his collection';
  perform public.visit_check_in(null, '20000000-0000-0000-0000-000000000002', null, null, null, now(), null);
  assert exists (select 1 from public.visits where retailer_id = '20000000-0000-0000-0000-000000000002'
                   and salesman_id = auth.uid() and planned_date = (now() at time zone 'Asia/Kolkata')::date), 'unplanned visit of his own';
end $$;
reset role;

-- ---------- 2. quotation → invoice by the salesman ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$
declare v_o uuid; v_i uuid; v_before numeric;
begin
  v_o := public.save_quotation(null, '20000000-0000-0000-0000-000000000002', 0, null,
    '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1,"discount_pct":2}]'::jsonb);
  -- he edits it before billing: 2 pieces now
  perform public.save_quotation(v_o, '20000000-0000-0000-0000-000000000002', 0, 'edited',
    '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":2,"discount_pct":2}]'::jsonb);
  assert (select qty from public.order_lines where order_id = v_o) = 2, 'quotation edited';
  begin
    perform public.save_quotation(v_o, '20000000-0000-0000-0000-000000000002', 0, null,
      '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":2,"discount_pct":9}]'::jsonb);
    raise exception 'discount cap ignored on edit' using errcode = 'ZZ999';
  exception when raise_exception then if sqlerrm not like '%at most%' then raise; end if;
  end;
  begin
    perform public.confirm_order(v_o, false, false);
    v_i := (select id from public.invoices where order_id = v_o);
  end;
  assert v_i is not null, 'invoice made by the salesman';
  assert (select status from public.orders where id = v_o) = 'invoiced', 'order invoiced';
  assert (select created_by from public.invoices where id = v_i) = auth.uid(), 'made by him';
  assert public.confirm_order(v_o) = v_i, 'a second tap returns the same invoice';
  insert into v1 values ('order1', v_o), ('inv1', v_i);
  -- a quotation for the switch-off, stock and credit checks
  insert into v1 values ('order2', public.save_quotation(null, '20000000-0000-0000-0000-000000000002', 0, null,
    '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]'::jsonb));
  insert into v1 values ('order_big', public.save_quotation(null, '20000000-0000-0000-0000-000000000002', 0, null,
    '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":100000}]'::jsonb));
end $$;
reset role;

-- someone else's quotation: refused
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
set role authenticated;
do $$ begin
  begin
    perform public.confirm_order((select v from v1 where k = 'order2'));
    raise exception 'Vikas invoiced Sachin''s order' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- switch off, stock short, credit limit, on hold
update public.company_settings set salesman_can_invoice = false;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$ begin
  begin
    perform public.confirm_order((select v from v1 where k = 'order2'));
    raise exception 'invoiced with the switch off' using errcode = 'ZZ999';
  exception when insufficient_privilege then if sqlerrm not like 'Invoices are made by the office%' then raise; end if;
  end;
end $$;
reset role;
update public.company_settings set salesman_can_invoice = true;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$ begin
  begin
    perform public.confirm_order((select v from v1 where k = 'order_big'));
    raise exception 'stock short not stopped' using errcode = 'ZZ999';
  exception when raise_exception then if sqlerrm not like 'Not enough stock%' then raise; end if;
  end;
  begin
    perform public.confirm_order((select v from v1 where k = 'order2'), false, false, current_date - 1, 'late');
    raise exception 'salesman back-dated an invoice' using errcode = 'ZZ999';
  exception when raise_exception then if sqlerrm not like '%dated today%' then raise; end if;
            when undefined_function then null;   -- production: no date parameter at all
  end;
end $$;
reset role;

update public.retailers set credit_limit = 1 where id = '20000000-0000-0000-0000-000000000002';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$ begin
  begin
    perform public.confirm_order((select v from v1 where k = 'order2'));
    raise exception 'credit limit not enforced for salesman' using errcode = 'ZZ999';
  exception when raise_exception then if sqlerrm not like 'Credit limit exceeded%' then raise; end if;
  end;
end $$;
reset role;
update public.retailers set credit_limit = 0, status = 'on_hold' where id = '20000000-0000-0000-0000-000000000002';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$ begin
  begin
    perform public.confirm_order((select v from v1 where k = 'order2'));
    raise exception 'on-hold shop invoiced' using errcode = 'ZZ999';
  exception when raise_exception then if sqlerrm not like 'Retailer account is on_hold%' then raise; end if;
  end;
end $$;
reset role;
update public.retailers set status = 'active' where id = '20000000-0000-0000-0000-000000000002';

-- the office invoices his other quotation: he is told
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
set role authenticated;
do $$ begin perform public.confirm_order((select v from v1 where k = 'order2')); end $$;
reset role;

-- ---------- 3. progress ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$
declare p jsonb := public.salesman_progress();
begin
  assert (p -> 'daily' ->> 'sales_target')::numeric = 500, 'daily target set by the manager';
  assert (p -> 'daily' ->> 'collection_target')::numeric = 50, 'daily collection target set';
  assert (p -> 'monthly' ->> 'sales_target')::numeric = 260000, 'monthly target';
  assert (p -> 'daily' ->> 'sales')::numeric >= (select grand_total from public.invoices where id = (select v from v1 where k = 'inv1')), 'his invoice counts today';
  assert (p -> 'daily' ->> 'collection')::numeric >= 60, 'his collection counts today';
  assert (p -> 'weekly' ->> 'sales_target')::numeric
         = 500 * public.working_days(greatest((p ->> 'week_start')::date, (p ->> 'period_start')::date), (p ->> 'week_end')::date), 'weekly from daily';
  begin
    perform public.salesman_progress('00000000-0000-0000-0000-0000000000a1');
    raise exception 'salesman read another''s progress' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
-- without a daily figure: monthly ÷ working days of the period
update public.targets set daily_sales_target = null where salesman_id = '00000000-0000-0000-0000-000000000005' and daily_sales_target = 500;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare p jsonb := public.salesman_progress('00000000-0000-0000-0000-000000000005');
begin
  assert (p -> 'daily' ->> 'sales_target')::numeric
         = round(260000.0 / public.working_days((p ->> 'period_start')::date, (p ->> 'period_end')::date)), 'daily = monthly ÷ working days';
end $$;
reset role;

-- ---------- 4. notifications ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
set role authenticated;
do $$ begin perform public.verify_payments(array[(select v from v1 where k = 'pay')]); end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$
begin
  assert exists (select 1 from public.notifications where kind = 'target_sales_day'), 'sales target hit';
  assert exists (select 1 from public.notifications where kind = 'target_collection_day'), 'collection target hit';
  assert (select count(*) from public.notifications where kind = 'target_sales_day') = 1, 'told once a day';
  assert exists (select 1 from public.notifications where kind = 'order_invoiced'
                   and url = '/m/orders/' || (select v from v1 where k = 'order2')), 'office invoice told';
  assert not exists (select 1 from public.notifications where kind = 'order_invoiced'
                   and url = '/m/orders/' || (select v from v1 where k = 'order1')), 'his own invoice is not news';
  assert exists (select 1 from public.notifications where kind = 'collection_verified'), 'verification told';
  assert not exists (select 1 from public.notifications where user_id <> auth.uid()), 'only his own';
  begin
    insert into public.notifications (user_id, kind, title) values (auth.uid(), 'x', 'x');
    raise exception 'wrote a notification directly' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.notify(public.current_tenant_id(), auth.uid(), 'x', 'x', null, null);
    raise exception 'called notify directly' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
  perform public.mark_notifications_read(array[(select id from public.notifications where kind = 'target_sales_day')]);
  assert (select read_at from public.notifications where kind = 'target_sales_day') is not null, 'marked read';
  assert exists (select 1 from public.notifications where read_at is null), 'others still unread';
  perform public.mark_notifications_read();
  assert not exists (select 1 from public.notifications where read_at is null), 'all read';
  perform public.save_push_subscription('https://push.example/abc', 'key', 'auth', 'test phone');
  perform public.save_push_subscription('https://push.example/abc', 'key2', 'auth2', 'test phone');
  assert (select count(*) from public.push_subscriptions) = 1, 'one row per phone';
end $$;
reset role;
-- the manager cannot read Sachin's notifications
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$ begin
  assert not exists (select 1 from public.notifications where user_id = '00000000-0000-0000-0000-000000000005'), 'private to him';
end $$;
reset role;

-- scheduled reminders run only for the server
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert public.scheduled_notifications('a9e70000-0000-4000-8000-000000000001', 'evening') >= 0, 'evening job runs';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$ begin
  begin
    perform public.scheduled_notifications('a9e70000-0000-4000-8000-000000000001', 'morning');
    raise exception 'a user ran the scheduled job' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------- 5. one phone at a time ----------
-- phone A signs in
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
select set_config('request.jwt.claims', '{"session_id":"sess-A"}', false);
set role authenticated;
do $$ begin
  assert public.device_check('Phone A') ->> 'status' = 'ok', 'first phone is taken';
  assert public.device_check('Phone A') ->> 'status' = 'ok', 'still ok';
end $$;
reset role;
-- phone B signs in: asked first
select set_config('request.jwt.claims', '{"session_id":"sess-B"}', false);
set role authenticated;
do $$
declare r jsonb := public.device_check('Phone B');
begin
  assert r ->> 'status' = 'other', 'phone B is asked';
  assert r ->> 'device' = 'Phone A', 'told which phone';
  perform public.device_claim('Phone B');
  assert public.device_check('Phone B') ->> 'status' = 'ok', 'phone B now in use';
end $$;
reset role;
-- phone A is out
select set_config('request.jwt.claims', '{"session_id":"sess-A"}', false);
set role authenticated;
do $$ begin
  assert public.device_check('Phone A') ->> 'status' = 'replaced', 'phone A signed out';
  begin
    perform public.device_claim('Phone A');
    raise exception 'an ended sign-in took the phone back' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
-- signing out frees the slot; office reset ends a phone
select set_config('request.jwt.claims', '{"session_id":"sess-B"}', false);
set role authenticated;
do $$ begin perform public.device_sign_out(); end $$;
reset role;
select set_config('request.jwt.claims', '{"session_id":"sess-C"}', false);
set role authenticated;
do $$ begin assert public.device_check('Phone C') ->> 'status' = 'ok', 'free slot taken without asking'; end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claims', '{"session_id":"sess-M"}', false);
set role authenticated;
do $$ begin
  assert public.device_check('Manager PC') ->> 'status' = 'ok', 'manager''s first device is taken without asking';
  assert public.device_reset('00000000-0000-0000-0000-000000000005') = 1, 'manager ends the phone';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
select set_config('request.jwt.claims', '{"session_id":"sess-C"}', false);
set role authenticated;
do $$ begin
  assert public.device_check('Phone C') ->> 'status' = 'replaced', 'reset phone is out';
  begin
    perform public.device_reset('00000000-0000-0000-0000-0000000000a1');
    raise exception 'salesman reset a phone' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claims', '', false);
select set_config('request.jwt.claim.sub', '', false);

\echo 'v1 salesman app v2: all passed'
