-- =============================================================================
-- 0058 tests: supply chain step 3 (supplier bills and payments)
--   1. switched off: nothing works; warehouse and billing cannot pay or see
--   2. advance in RMB against a PO, with the rupees debited (rate 12.6)
--   3. goods bill at 12.55 takes the advance: exchange loss 300
--   4. bills of a PO never above the PO; same currency only
--   5. balance paid at 12.50: exchange gain 700; bill paid; no overpaying
--   6. service bill for shipment costs: costs billed, actual, locked; cancel
--      the bill and they unlock
--   7. a paid bill cannot be cancelled; cancelling a payment reopens the bill
-- Runs in the APEX TRADING CO. test tenant with users of m0
-- (Super Admin 01, Manager 02, Billing 03, Warehouse 04).
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '', false);

create temp table w7 (k text primary key, v uuid);
grant all on w7 to authenticated;

insert into public.suppliers (id, name, country, currency, supplier_kind, credit_days)
values ('70000000-0000-0000-0000-000000005801', 'Foshan Adapter Co.', 'China', 'CNY', 'china', 30),
       ('70000000-0000-0000-0000-000000005802', 'Bluewave Logistics', 'India', 'INR', 'freight', 15);
insert into public.warehouses (id, name, brand_id, purpose, site)
select '60000000-0000-0000-0000-000000005801', 'Pune QC hold', id, 'qc_hold', 'Pune' from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';
insert into public.products (id, name, brand_id, sku, purchase_cost, purchase_cost_mode, retailer_price, mrp, gst_rate, item_type)
select '30000000-0000-0000-0000-000000005801', '33W adapter unit (bare)', id, 'CQ-A33', 0, 'exclusive', 0, 0, 18, 'component'
  from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';

-- ---------- 1. Switched off ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
begin
  perform public.record_supply_payment('70000000-0000-0000-0000-000000005801', current_date, 'CNY', 1, 12, 'tt', null, null, null, '[]');
  raise exception 'worked while off';
exception when insufficient_privilege then null;
end $$;
reset role;
update public.company_settings set supply_chain = true;

-- PO ¥20,000 (1,000 x ¥20) at 12.5, approved; shipment with costs
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
declare v_o uuid;
begin
  v_o := public.save_supply_order(null, '70000000-0000-0000-0000-000000005801', 'CNY', 12.5, current_date, 'bank',
          '60000000-0000-0000-0000-000000005801', current_date, null, null, null, null, null, null,
          '[{"product_id":"30000000-0000-0000-0000-000000005801","qty":1000,"unit_price":20}]');
  perform public.move_supply_order(v_o, 'submit');
  insert into w7 values ('po', v_o), ('line', (select id from public.supply_order_lines where order_id = v_o));
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$ begin perform public.move_supply_order((select v from w7 where k = 'po'), 'approve'); end $$;
reset role;

-- warehouse cannot pay; billing cannot pay
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);
set role authenticated;
do $$
begin
  perform public.record_supply_payment('70000000-0000-0000-0000-000000005801', current_date, 'CNY', 1, 12, 'tt', null, null, null, '[]');
  raise exception 'warehouse paid';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ---------- 2–5. Advance, bill, balance ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
declare v_o uuid := (select v from w7 where k = 'po'); v_adv uuid; v_bill uuid; v_pay uuid; r record;
begin
  begin
    perform public.record_supply_payment('70000000-0000-0000-0000-000000005801', current_date, 'USD', 800, 67200, 'tt', null, v_o, null, '[]');
    raise exception 'USD advance on an RMB order';
  exception when others then assert sqlerrm like '%same currency%', sqlerrm;
  end;
  -- 30% advance ¥6,000; bank debited ₹75,600 (12.6)
  v_adv := public.record_supply_payment('70000000-0000-0000-0000-000000005801', current_date, 'CNY', 6000, 75600, 'tt', 'SWIFT123', v_o, '30% advance', '[]');
  insert into w7 values ('adv', v_adv);
  assert (select exchange_rate = 12.6 and payment_no like '%/SPY/%' from public.supply_payments where id = v_adv), 'rate of the payment';
  assert (select unallocated_fc from public.supply_payment_balances where payment_id = v_adv) = 6000, 'all advance';

  begin
    perform public.save_supply_bill('70000000-0000-0000-0000-000000005801', 'goods', v_o, null, null, 'CI-1', current_date, null,
              'USD', 84, 100, 0, null);
    raise exception 'USD bill on an RMB order';
  exception when others then assert sqlerrm like '%same currency%', sqlerrm;
  end;
  -- invoice ¥20,000 at 12.55 = ₹2,51,000; takes the ¥6,000 advance
  v_bill := public.save_supply_bill('70000000-0000-0000-0000-000000005801', 'goods', v_o, null, null, 'CI-2026-118', current_date, null,
              'CNY', 12.55, 20000, 0, null);
  insert into w7 values ('bill', v_bill);
  select * into r from public.supply_bill_balances where bill_id = v_bill;
  assert r.amount_inr = 251000 and r.paid_fc = 6000 and r.balance_fc = 14000 and r.pay_status = 'part_paid'
         and r.due_date = current_date + 30, 'bill ' || row_to_json(r)::text;
  assert (select inr_at_bill = 75300 and inr_at_payment = 75600 and fx_diff = 300
            from public.supply_payment_allocations where payment_id = v_adv), 'advance: loss 300';
  begin
    perform public.save_supply_bill('70000000-0000-0000-0000-000000005801', 'goods', v_o, null, null, 'CI-X', current_date, null,
              'CNY', 12.55, 1, 0, null);
    raise exception 'billed above the order';
  exception when others then assert sqlerrm like '%already billed%', sqlerrm;
  end;
  -- balance ¥14,000 paid at ₹1,75,000 (12.5): gain 700
  v_pay := public.record_supply_payment('70000000-0000-0000-0000-000000005801', current_date, 'CNY', 14000, 175000, 'tt', 'SWIFT456', null, null,
             jsonb_build_array(jsonb_build_object('bill_id', v_bill, 'amount', 14000)));
  insert into w7 values ('pay', v_pay);
  select * into r from public.supply_bill_balances where bill_id = v_bill;
  assert r.pay_status = 'paid' and r.balance_fc = 0 and r.fx_diff = -400, 'paid; net gain 400 ' || row_to_json(r)::text;
  begin
    perform public.apply_supply_payment(v_adv, v_bill, 1);
    raise exception 'overpaid';
  exception when others then assert sqlerrm like '%only 0 CNY left%', sqlerrm;
  end;
  begin
    perform public.record_supply_payment('70000000-0000-0000-0000-000000005801', current_date, 'CNY', 10, 126, 'tt', null, null, null,
              jsonb_build_array(jsonb_build_object('bill_id', v_bill, 'amount', 20)));
    raise exception 'allocated more than the payment';
  exception when others then assert sqlerrm like '%more than the payment%', sqlerrm;
  end;
end $$;
reset role;

-- ---------- 6. Service bill for shipment costs ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_s uuid; v_f uuid; v_c uuid; v_b uuid;
begin
  v_s := public.save_shipment(null, 'sea', '70000000-0000-0000-0000-000000005802', null, null, null, null, null, null, null, null, null,
           jsonb_build_array(jsonb_build_object('order_line_id', (select v from w7 where k = 'line'), 'qty', 1000)));
  v_f := public.save_shipment_cost(null, v_s, 'freight', '70000000-0000-0000-0000-000000005802', null, null, 'INR', 30000, null, 'value', true, null);
  v_c := public.save_shipment_cost(null, v_s, 'cha', null, null, null, 'INR', 5000, null, 'value', true, null);
  insert into w7 values ('shp', v_s), ('freight', v_f), ('cha', v_c);
  begin
    perform public.save_supply_bill('70000000-0000-0000-0000-000000005801', 'service', null, v_s, array[v_f], 'X', current_date, null,
              'INR', 1, 0, 0, null);
    raise exception 'another supplier billed the forwarder''s cost';
  exception when others then assert sqlerrm like '%another supplier%', sqlerrm;
  end;
  v_b := public.save_supply_bill('70000000-0000-0000-0000-000000005802', 'service', null, v_s, array[v_f, v_c], 'BW/889', current_date, null,
           'INR', 1, 0, 6300, null);
  insert into w7 values ('sbill', v_b);
  assert (select amount_fc = 35000 and amount_inr = 35000 and gst_inr = 6300 and due_date = current_date + 15
            from public.supply_bills where id = v_b), 'service bill = its costs, GST apart';
  assert (select balance_fc from public.supply_bill_balances where bill_id = v_b) = 41300, 'GST is paid to the supplier with the bill';
  assert not exists (select 1 from public.shipment_costs where shipment_id = v_s and (is_estimate or supply_bill_id is distinct from v_b
                       or vendor_id is distinct from '70000000-0000-0000-0000-000000005802')), 'costs billed, actual';
  begin
    perform public.save_shipment_cost(v_c, null, 'cha', null, null, null, 'INR', 5500, null, 'value', false, null);
    raise exception 'changed a billed cost';
  exception when others then assert sqlerrm like '%is on bill%', sqlerrm;
  end;
  begin
    perform public.delete_shipment_cost(v_c);
    raise exception 'removed a billed cost';
  exception when others then assert sqlerrm like '%is on bill%', sqlerrm;
  end;
  begin
    perform public.save_supply_bill('70000000-0000-0000-0000-000000005802', 'service', null, v_s, array[v_c], 'BW/890', current_date, null,
              'INR', 1, 0, 0, null);
    raise exception 'billed twice';
  exception when others then assert sqlerrm like '%already on another bill%', sqlerrm;
  end;
  begin
    perform public.save_supply_bill('70000000-0000-0000-0000-000000005802', 'other', null, null, null, 'X', current_date, null,
              'USD', 84, 100, 10, null);
    raise exception 'GST on a USD bill';
  exception when others then assert sqlerrm like '%GST goes only on a rupee bill%', sqlerrm;
  end;
  perform public.cancel_supply_bill(v_b, 'wrong bill');
  perform public.save_shipment_cost(v_c, null, 'cha', null, null, null, 'INR', 5500, null, 'value', false, null);
  assert (select amount_inr from public.shipment_costs where id = v_c) = 5500, 'unlocked after the bill was cancelled';
end $$;
reset role;

-- ---------- 7. Cancel ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_bill uuid := (select v from w7 where k = 'bill');
begin
  begin
    perform public.cancel_supply_bill(v_bill, 'test');
    raise exception 'cancelled a paid bill';
  exception when others then assert sqlerrm like '%Payments settle this bill%', sqlerrm;
  end;
  perform public.cancel_supply_payment((select v from w7 where k = 'pay'), 'wrong account');
  assert (select balance_fc = 14000 and pay_status = 'part_paid' and fx_diff = 300 from public.supply_bill_balances where bill_id = v_bill),
    'bill open again for the cancelled part';
  assert (select unallocated_fc = 0 and status = 'cancelled' from public.supply_payment_balances where payment_id = (select v from w7 where k = 'pay')),
    'cancelled payment';
end $$;
reset role;

-- ---------- Who sees what ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);  -- warehouse
set role authenticated;
do $$
begin
  assert (select count(*) from public.supply_bills) = 0 and (select count(*) from public.supply_payments) = 0, 'warehouse sees no money';
  assert (select count(*) from public.supply_bill_balances) = 0, 'nor balances';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$
begin
  assert (select count(*) from public.supply_bills) = 0, 'billing sees no supply bills';
end $$;
reset role;

update public.company_settings set supply_chain = null;
\echo 'w7 supply bills and payments: all passed'
