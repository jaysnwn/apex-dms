-- =============================================================================
-- Whose target an order or payment counts in (0050)
--
--   1. office entries go to the shop's salesman (own, else the route's);
--      a personal customer's go to nobody
--   2. only a Manager / Super Admin may choose another salesman or Office;
--      a salesman's own entries stay his
--   3. set_sales_salesman moves an order or a verified payment, with a
--      reason, logged and notified; money still with a salesman cannot move
--   4. office_entries lists what counts for nobody (office only)
--   5. the moved payment counts in the salesman's progress
-- Uses the users of m0 (Asha admin 01, manager 02, billing 03, Sachin 05) and
-- Vikas (a1) from v1.
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '', false);

create temp table w1 (k text primary key, v uuid);
grant all on w1 to authenticated;

-- Vikas: a working salesman of this business
insert into public.tenant_members (tenant_id, user_id, role, is_active)
values (public.current_tenant_id(), '00000000-0000-0000-0000-0000000000a1', 'salesman', true)
on conflict (tenant_id, user_id) do update set role = 'salesman', is_active = true, removed_at = null;

-- W1-A: Vikas's own shop. W1-B: assigned to someone who is no salesman, on Sachin's route.
insert into public.retailers (id, code, shop_name, owner_name, mobile, billing_address, billing_city, billing_state_code, credit_days, salesman_id, route_id)
values ('20000000-0000-0000-0000-0000000000e1', 'W1-A', 'Vikas Shop', 'A', '9822000881', 'Main road', 'Sangamner', '27', 15, '00000000-0000-0000-0000-0000000000a1', null),
       ('20000000-0000-0000-0000-0000000000e2', 'W1-B', 'Route Shop', 'B', '9822000882', 'Main road', 'Sangamner', '27', 15, '00000000-0000-0000-0000-000000000002',
        '10000000-0000-0000-0000-000000000001');
update public.routes set default_salesman_id = '00000000-0000-0000-0000-000000000005' where id = '10000000-0000-0000-0000-000000000001';
delete from public.notifications where user_id = '00000000-0000-0000-0000-0000000000a1';

-- ---------- 1. office entries go to the shop's salesman ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$
declare v_o uuid; v_p uuid;
begin
  assert public.shop_salesman('20000000-0000-0000-0000-0000000000e1') = '00000000-0000-0000-0000-0000000000a1', 'own salesman';
  assert public.shop_salesman('20000000-0000-0000-0000-0000000000e2') = '00000000-0000-0000-0000-000000000005', 'a manager is no salesman: the route''s';
  assert public.shop_salesman('20000000-0000-0000-0000-0000000000f1') is null, 'personal customer: nobody';

  v_o := public.save_quotation(null, '20000000-0000-0000-0000-0000000000e1', 15, null,
           '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]');
  assert (select salesman_id from public.orders where id = v_o) = '00000000-0000-0000-0000-0000000000a1', 'billing order: Vikas';
  v_o := public.save_quotation(null, '20000000-0000-0000-0000-0000000000e2', 15, null,
           '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]');
  assert (select salesman_id from public.orders where id = v_o) = '00000000-0000-0000-0000-000000000005', 'billing order: route salesman';
  v_o := public.save_quotation(null, '20000000-0000-0000-0000-0000000000f1', 0, null,
           '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]');
  assert (select salesman_id from public.orders where id = v_o) is null, 'personal customer order: Office';
  insert into w1 values ('office_order', v_o);

  v_p := public.record_payment('20000000-0000-0000-0000-0000000000e1', 100, 'cash');
  assert (select collected_by from public.payments where id = v_p) = '00000000-0000-0000-0000-0000000000a1', 'billing payment: Vikas';
  assert (select verified_at from public.payments where id = v_p) is not null, 'office payment verified at once';

  -- billing cannot choose
  begin
    perform public.record_payment('20000000-0000-0000-0000-0000000000e1', 10, 'cash', p_no_salesman => true);
    raise exception 'billing chose the salesman' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.save_quotation(null, '20000000-0000-0000-0000-0000000000e1', 15, null,
              '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]', null, '00000000-0000-0000-0000-000000000005');
    raise exception 'billing chose the salesman' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------- 2. the manager chooses ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_o uuid; v_p uuid;
begin
  v_o := public.save_quotation(null, '20000000-0000-0000-0000-0000000000e1', 15, null,
           '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]', p_no_salesman => true);
  assert (select salesman_id from public.orders where id = v_o) is null, 'manager picked Office';
  -- editing the quotation without a choice keeps it; with a choice moves it
  perform public.save_quotation(v_o, '20000000-0000-0000-0000-0000000000e1', 15, null, '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":2}]');
  assert (select salesman_id from public.orders where id = v_o) is null, 'edit keeps Office';
  perform public.save_quotation(v_o, '20000000-0000-0000-0000-0000000000e1', 15, null, '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":2}]',
            null, '00000000-0000-0000-0000-000000000005');
  assert (select salesman_id from public.orders where id = v_o) = '00000000-0000-0000-0000-000000000005', 'edit with a choice';
  begin
    perform public.save_quotation(null, '20000000-0000-0000-0000-0000000000e1', 15, null,
              '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]', null, '00000000-0000-0000-0000-000000000003');
    raise exception 'billing user taken as a salesman' using errcode = 'ZZ999';
  exception when raise_exception then if sqlerrm <> 'Choose an active salesman' then raise; end if;
  end;

  v_p := public.record_payment('20000000-0000-0000-0000-0000000000e2', 40, 'cash', p_no_salesman => true);
  assert (select collected_by from public.payments where id = v_p) is null, 'manager payment: Office';
  insert into w1 values ('office_pay', v_p);
  v_p := public.record_payment('20000000-0000-0000-0000-0000000000e2', 30, 'upi', p_reference => 'UPI1', p_salesman => '00000000-0000-0000-0000-000000000005');
  assert (select collected_by from public.payments where id = v_p) = '00000000-0000-0000-0000-000000000005', 'manager payment: Sachin';
end $$;
reset role;

-- ---------- a salesman's own entries stay his ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$
declare v_p uuid;
begin
  begin
    perform public.record_payment('20000000-0000-0000-0000-0000000000e1', 10, 'cash', p_salesman => '00000000-0000-0000-0000-0000000000a1');
    raise exception 'salesman gave his money to another' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
  v_p := public.record_payment('20000000-0000-0000-0000-0000000000e1', 20, 'cash');
  assert (select collected_by from public.payments where id = v_p) = auth.uid(), 'his own collection, on Vikas''s shop';
  assert (select verified_at from public.payments where id = v_p) is null, 'still with him';
  insert into w1 values ('cash_with_sachin', v_p);
  begin
    perform public.office_entries(current_date - 30, current_date);
  end;
  assert not exists (select 1 from public.office_entries(current_date - 30, current_date)), 'a salesman sees no office entries';
end $$;
reset role;

-- ---------- 3. moving existing entries ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$ begin
  begin
    perform public.set_sales_salesman('payment', (select v from w1 where k = 'office_pay'), '00000000-0000-0000-0000-0000000000a1', 'He took it');
    raise exception 'billing moved a payment' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
  -- 4. office entries, as the office sees them
  assert exists (select 1 from public.office_entries(current_date - 30, current_date) e
                  where e.kind = 'payment' and e.id = (select v from w1 where k = 'office_pay')
                    and e.suggested = '00000000-0000-0000-0000-000000000005'), 'office payment listed with a suggestion';
  assert exists (select 1 from public.office_entries(current_date - 30, current_date) e
                  where e.kind = 'order' and e.id = (select v from w1 where k = 'office_order') and e.suggested is null), 'office order listed';
  assert not exists (select 1 from public.office_entries(current_date - 30, current_date) e
                  where e.id = (select v from w1 where k = 'cash_with_sachin')), 'a salesman''s collection is not an office entry';
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
declare v_before jsonb := public.salesman_progress('00000000-0000-0000-0000-0000000000a1');
begin
  begin
    perform public.set_sales_salesman('payment', (select v from w1 where k = 'office_pay'), '00000000-0000-0000-0000-0000000000a1', '  ');
    raise exception 'moved without a reason' using errcode = 'ZZ999';
  exception when raise_exception then if sqlerrm <> 'Enter the reason' then raise; end if;
  end;
  begin
    perform public.set_sales_salesman('payment', (select v from w1 where k = 'cash_with_sachin'), '00000000-0000-0000-0000-0000000000a1', 'x');
    raise exception 'moved money still with a salesman' using errcode = 'ZZ999';
  exception when raise_exception then if sqlerrm not like 'This money is still with%' then raise; end if;
  end;
  begin
    perform public.set_sales_salesman('order', (select v from w1 where k = 'office_order'), '00000000-0000-0000-0000-000000000002', 'x');
    raise exception 'a manager taken as a salesman' using errcode = 'ZZ999';
  exception when raise_exception then if sqlerrm <> 'Choose an active salesman' then raise; end if;
  end;

  perform public.set_sales_salesman('payment', (select v from w1 where k = 'office_pay'), '00000000-0000-0000-0000-0000000000a1', 'He took it, app was down');
  assert (select collected_by from public.payments where id = (select v from w1 where k = 'office_pay')) = '00000000-0000-0000-0000-0000000000a1', 'payment moved';
  assert ((public.salesman_progress('00000000-0000-0000-0000-0000000000a1') -> 'daily' ->> 'collection')::numeric)
         = (v_before -> 'daily' ->> 'collection')::numeric + 40, 'counts in Vikas''s collection today';
  assert exists (select 1 from public.audit_log where table_name = 'payment_salesman' and record_id = (select v from w1 where k = 'office_pay')::text
                   and new_data ->> 'reason' = 'He took it, app was down' and old_data -> 'collected_by' = 'null'::jsonb), 'logged with the reason';
  begin
    perform public.set_sales_salesman('payment', (select v from w1 where k = 'office_pay'), '00000000-0000-0000-0000-0000000000a1', 'again');
    raise exception 'moved twice to the same' using errcode = 'ZZ999';
  exception when raise_exception then if sqlerrm not like 'The payment already counts for%' then raise; end if;
  end;

  perform public.set_sales_salesman('order', (select v from w1 where k = 'office_order'), '00000000-0000-0000-0000-0000000000a1', 'His order');
  assert (select salesman_id from public.orders where id = (select v from w1 where k = 'office_order')) = '00000000-0000-0000-0000-0000000000a1', 'order moved';
  perform public.set_sales_salesman('order', (select v from w1 where k = 'office_order'), null, 'Counter sale after all');
  assert (select salesman_id from public.orders where id = (select v from w1 where k = 'office_order')) is null, 'back to Office';
  assert (select count(*) from public.audit_log where table_name = 'order_salesman' and record_id = (select v from w1 where k = 'office_order')::text) = 2, 'both moves logged';
end $$;
reset role;

do $$ begin
  assert exists (select 1 from public.notifications where user_id = '00000000-0000-0000-0000-0000000000a1' and kind = 'payment_assigned'), 'Vikas told about the collection';
  assert exists (select 1 from public.notifications where user_id = '00000000-0000-0000-0000-0000000000a1' and kind = 'order_assigned'), 'Vikas told about the order';
end $$;

\echo 'w1 sales salesman: all passed'
