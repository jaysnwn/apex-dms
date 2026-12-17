-- =============================================================================
-- w9d: supplier quotations and comparison (0066)
--   switched off: nothing works; office only; one quote per supplier;
--   award / reopen / cancel; expired quotes cannot be awarded.
-- Users of m0: Super Admin 01, Manager 02, Billing 03, Warehouse 04.
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '', false);
create temp table w9d (k text primary key, v uuid);
grant all on w9d to authenticated;

insert into public.suppliers (id, name, currency, country) values
  ('70000000-0000-0000-0000-000000006601', 'TEST Shenzhen Cells', 'CNY', 'China'),
  ('70000000-0000-0000-0000-000000006602', 'TEST Delhi Moulders', 'INR', 'India'),
  ('70000000-0000-0000-0000-000000006603', 'TEST Old Supplier', 'INR', 'India');
update public.suppliers set is_active = false where id = '70000000-0000-0000-0000-000000006603';

-- ---------- Switched off ----------
update public.company_settings set supply_chain = null where tenant_id = 'a9e70000-0000-4000-8000-000000000001';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$ begin
  perform public.save_rfq(null, '30000000-0000-0000-0000-000000006001', 1000, null, null);
  raise exception 'worked while switched off';
exception when sqlstate 'P0001' or sqlstate '42501' then null;
end $$;
reset role;
update public.company_settings set supply_chain = true where tenant_id = 'a9e70000-0000-4000-8000-000000000001';

-- ---------- Manager asks for quotes ----------
set role authenticated;
do $$
declare v_r uuid; v_q1 uuid; v_q2 uuid;
begin
  v_r := public.save_rfq(null, '30000000-0000-0000-0000-000000006001', 1000, current_date + 30, 'Bare 65W GaN units, CE marked');
  assert (select rfq_no from public.rfqs where id = v_r) like '%/RFQ/%', 'numbered RFQ';
  assert (select status from public.rfqs where id = v_r) = 'open', 'open';

  v_q1 := public.save_rfq_quote(null, v_r, '70000000-0000-0000-0000-000000006601', current_date, 'CNY', 24.5, 500, 45, current_date + 30, '30% advance, FOB Shenzhen', null);
  v_q2 := public.save_rfq_quote(null, v_r, '70000000-0000-0000-0000-000000006602', current_date, 'INR', 330, 200, 15, current_date - 0, 'Net 30', null);
  begin
    perform public.save_rfq_quote(null, v_r, '70000000-0000-0000-0000-000000006601', current_date, 'CNY', 24, null, null, null, null, null);
    raise exception 'second quote from the same supplier';
  exception when sqlstate 'P0001' then assert sqlerrm like '%already quoted%', sqlerrm;
  end;
  begin
    perform public.save_rfq_quote(null, v_r, '70000000-0000-0000-0000-000000006603', current_date, 'INR', 300, null, null, null, null, null);
    raise exception 'inactive supplier quoted';
  exception when sqlstate 'P0001' then null;
  end;
  begin
    perform public.save_rfq_quote(null, v_r, '70000000-0000-0000-0000-000000006602', current_date + 1, 'INR', 300, null, null, null, null, null);
    raise exception 'future date';
  exception when sqlstate 'P0001' then null;
  end;
  -- edit a quote (revised price)
  perform public.save_rfq_quote(v_q1, null, '70000000-0000-0000-0000-000000006601', current_date, 'CNY', 24.2, 500, 40, current_date + 30, '30% advance, FOB Shenzhen', 'revised');
  assert (select unit_price from public.rfq_quotes where id = v_q1) = 24.2 and (select rfq_id from public.rfq_quotes where id = v_q1) = v_r, 'revised in place';

  perform public.award_rfq(v_r, v_q1);
  assert (select status = 'awarded' and awarded_quote_id = v_q1 from public.rfqs where id = v_r), 'awarded';
  begin
    perform public.delete_rfq_quote(v_q1);
    raise exception 'deleted the awarded quote';
  exception when sqlstate 'P0001' then null;
  end;
  perform public.award_rfq(v_r, null);
  assert (select status = 'open' and awarded_quote_id is null from public.rfqs where id = v_r), 'reopened';
  perform public.delete_rfq_quote(v_q2);
  assert (select count(*) from public.rfq_quotes where rfq_id = v_r) = 1, 'one quote left';
  insert into w9d values ('rfq', v_r), ('q1', v_q1);
end $$;
reset role;

-- An expired quote cannot be awarded (date moved back by the server)
update public.rfq_quotes set quote_date = current_date - 60, valid_until = current_date - 1 where id = (select v from w9d where k = 'q1');
set role authenticated;
do $$ begin
  perform public.award_rfq((select v from w9d where k = 'rfq'), (select v from w9d where k = 'q1'));
  raise exception 'awarded an expired quote';
exception when sqlstate 'P0001' then assert sqlerrm like '%expired%', sqlerrm;
end $$;
do $$ begin
  begin
    perform public.cancel_rfq((select v from w9d where k = 'rfq'), ' ');
    raise exception 'cancelled without a reason';
  exception when sqlstate 'P0001' then null;
  end;
  perform public.cancel_rfq((select v from w9d where k = 'rfq'), 'bought elsewhere');
  assert (select status from public.rfqs where id = (select v from w9d where k = 'rfq')) = 'cancelled', 'cancelled';
  begin
    perform public.save_rfq_quote(null, (select v from w9d where k = 'rfq'), '70000000-0000-0000-0000-000000006602', current_date, 'INR', 1, null, null, null, null, null);
    raise exception 'quoted on a cancelled request';
  exception when sqlstate 'P0001' then assert sqlerrm like '%is cancelled', sqlerrm;
  end;
end $$;
reset role;

-- ---------- Who sees what ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);  -- warehouse
set role authenticated;
do $$ begin
  assert (select count(*) from public.rfqs) = 0 and (select count(*) from public.rfq_quotes) = 0, 'warehouse sees no prices';
  begin
    perform public.save_rfq(null, '30000000-0000-0000-0000-000000006001', 10, null, null);
    raise exception 'warehouse asked for quotes';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$ begin
  assert (select count(*) from public.rfqs) = 0, 'billing sees nothing';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
update public.company_settings set supply_chain = null where tenant_id = 'a9e70000-0000-4000-8000-000000000001';
\echo 'w9d supplier quotations: all passed'
