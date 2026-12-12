-- =============================================================================
-- 0055 tests: supply chain step 1 (foundations and China purchasing)
--   1. switched off: nothing works, Apex unchanged
--   2. item types: a component cannot go on a quotation
--   3. purchase order in RMB: draft, submit, the same Manager cannot approve,
--      a Super Admin approves; rate frozen; totals in RMB and rupees
--   4. goods receipt: over-receipt refused; received / damaged / short counted;
--      batch with cost = price x rate; stock in QC hold, damaged in Rejected
--   5. held stock is not available for sale and cannot be dispatched
--   6. QC: totals must match; accepted to saleable stock, rejected to Rejected;
--      product cost = batch cost; order received when all lines are settled
--   7. warehouse staff receive; billing cannot see purchase orders
-- Runs in the APEX TRADING CO. test tenant with users of m0
-- (Super Admin 01, Manager 02, Billing 03, Warehouse 04).
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '', false);

create temp table w5 (k text primary key, v uuid);
grant all on w5 to authenticated;

-- Fixtures (as the server)
insert into public.suppliers (id, name, country, currency, supplier_kind, local_name)
values ('70000000-0000-0000-0000-000000005501', 'Shenzhen Power Co.', 'China', 'CNY', 'china', '深圳电源');
insert into public.warehouses (id, name, brand_id, purpose, site)
select '60000000-0000-0000-0000-000000005501', 'Delhi QC hold', id, 'qc_hold', 'Delhi' from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';
insert into public.warehouses (id, name, brand_id, purpose, site)
select '60000000-0000-0000-0000-000000005502', 'Delhi Rejected', id, 'rejected', 'Delhi' from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';
insert into public.warehouses (id, name, brand_id, site)
select '60000000-0000-0000-0000-000000005503', 'Sangamner Main', id, 'Sangamner' from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';
insert into public.products (id, name, brand_id, sku, purchase_cost, purchase_cost_mode, retailer_price, mrp, gst_rate, item_type)
select '30000000-0000-0000-0000-000000005501', '65W charger unit (bare)', id, 'CQ-U65', 0, 'exclusive', 0, 0, 18, 'component'
  from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';
insert into public.products (id, name, brand_id, sku, purchase_cost, purchase_cost_mode, retailer_price, mrp, gst_rate)
select '30000000-0000-0000-0000-000000005502', '65W GaN Charger', id, 'CQ-G65', 0, 'exclusive', 1499, 2499, 18
  from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';

-- ---------- 1. Switched off ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
begin
  assert not public.supply_chain_on(), 'off by default';
  begin
    perform public.save_exchange_rate('CNY', current_date, 12.5, 'test');
    raise exception 'worked while off';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
update public.company_settings set supply_chain = true;

-- ---------- 2. A component cannot be sold ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$
begin
  perform public.save_quotation(null, '20000000-0000-0000-0000-000000000001', 15, null,
          '[{"product_id":"30000000-0000-0000-0000-000000005501","qty":1}]');
  raise exception 'component accepted on a quotation';
exception when others then
  assert sqlerrm like '%Only finished goods%', 'component refused: ' || sqlerrm;
end $$;
reset role;

-- ---------- 3. Purchase order in RMB ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
declare v_o uuid; v_lines jsonb;
begin
  perform public.save_exchange_rate('CNY', current_date, 12.5, 'bank');
  v_o := public.save_supply_order(null, '70000000-0000-0000-0000-000000005501', 'CNY', 12.5, current_date, 'bank',
           '60000000-0000-0000-0000-000000005501', current_date, null, null, current_date + 40, '30% advance', 30, null,
           '[{"product_id":"30000000-0000-0000-0000-000000005501","qty":100,"unit_price":25},
             {"product_id":"30000000-0000-0000-0000-000000005502","qty":10,"unit_price":40}]');
  insert into w5 values ('po', v_o);
  assert (select total_fc = 2900 and total_inr = 36250 and status = 'draft' and po_no like '%/PO/%'
            from public.supply_orders where id = v_o), 'RMB 2,900 = INR 36,250';
  perform public.move_supply_order(v_o, 'submit');
  begin
    perform public.move_supply_order(v_o, 'approve');
    raise exception 'approved own order';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.save_supply_order(v_o, '70000000-0000-0000-0000-000000005501', 'CNY', 13, current_date, 'bank',
             '60000000-0000-0000-0000-000000005501', current_date, null, null, null, null, null, null,
             '[{"product_id":"30000000-0000-0000-0000-000000005501","qty":100,"unit_price":25}]');
    raise exception 'changed after submit';
  exception when others then
    assert sqlerrm like '%Only a draft%', sqlerrm;
  end;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
declare v_o uuid := (select v from w5 where k = 'po');
begin
  perform public.move_supply_order(v_o, 'approve');
  perform public.move_supply_order(v_o, 'ordered');
  begin
    perform public.move_supply_order(v_o, 'ordered');
    raise exception 'went backwards';
  exception when others then assert sqlerrm like '%already past%', sqlerrm;
  end;
  assert (select status = 'ordered' and exchange_rate = 12.5 and approved_by = '00000000-0000-0000-0000-000000000001'
            from public.supply_orders where id = v_o), 'ordered, rate frozen';
  assert (select count(*) from public.supply_order_events where order_id = v_o) = 4, 'trail: created, submitted, approved, ordered';
end $$;
reset role;

-- ---------- 4. Goods receipt (warehouse staff) ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);  -- warehouse
set role authenticated;
do $$
declare v_o uuid := (select v from w5 where k = 'po'); v_l1 uuid; v_l2 uuid; v_grn uuid;
begin
  select id into v_l1 from public.supply_order_lines where order_id = v_o and line_no = 1;
  select id into v_l2 from public.supply_order_lines where order_id = v_o and line_no = 2;
  begin
    perform public.receive_supply_order(v_o, '60000000-0000-0000-0000-000000005501', current_date, null, null, null,
            jsonb_build_array(jsonb_build_object('order_line_id', v_l1, 'received', 101)));
    raise exception 'over-receipt accepted';
  exception when others then assert sqlerrm like '%more than ordered%', sqlerrm;
  end;
  begin
    perform public.receive_supply_order(v_o, '60000000-0000-0000-0000-000000005503', current_date, null, null, null,
            jsonb_build_array(jsonb_build_object('order_line_id', v_l1, 'received', 10)));
    raise exception 'received straight into saleable stock';
  exception when others then assert sqlerrm like '%Receiving or QC hold%', sqlerrm;
  end;
  -- 98 of 100 arrive (3 damaged), 2 short; line 2 not yet
  v_grn := public.receive_supply_order(v_o, '60000000-0000-0000-0000-000000005501', current_date, 'DL01AB1234', 'VRL', null,
            jsonb_build_array(jsonb_build_object('order_line_id', v_l1, 'received', 98, 'damaged', 3, 'short', 2)));
  insert into w5 values ('grn', v_grn);
  assert (select received_qty = 98 and damaged_qty = 3 and short_qty = 2 from public.supply_order_lines where id = v_l1), 'line counts';
  assert (select status from public.supply_orders where id = v_o) = 'partly_received', 'partly received';
end $$;
reset role;

do $$
declare v_b public.stock_batches%rowtype;
begin
  select * into v_b from public.stock_batches where product_id = '30000000-0000-0000-0000-000000005501';
  assert v_b.unit_cost = 312.5 and v_b.cost_status = 'estimated' and v_b.supplier_id = '70000000-0000-0000-0000-000000005501',
    'batch cost = RMB 25 x 12.5';
  assert (select sum(qty) from public.stock_movements where batch_id = v_b.id and warehouse_id = '60000000-0000-0000-0000-000000005501') = 95,
    '95 good units in QC hold';
  assert (select sum(qty) from public.stock_movements where batch_id = v_b.id and warehouse_id = '60000000-0000-0000-0000-000000005502') = 3,
    '3 damaged in Rejected';
  -- 5. Held stock is not for sale
  assert public.product_available('30000000-0000-0000-0000-000000005501') = 0, 'nothing available while on hold';
  begin
    insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reference_type, reason)
    values ('30000000-0000-0000-0000-000000005501', '60000000-0000-0000-0000-000000005501', 'dispatch', -1, 'dispatch', 'test');
    raise exception 'dispatched from QC hold';
  exception when others then assert sqlerrm like '%cannot be dispatched%', sqlerrm;
  end;
end $$;

-- ---------- 6. QC ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);  -- warehouse
set role authenticated;
do $$
declare v_line uuid; v_o uuid := (select v from w5 where k = 'po'); v_l2 uuid;
begin
  select id into v_line from public.goods_receipt_lines where receipt_id = (select v from w5 where k = 'grn');
  begin
    perform public.qc_receipt_line(v_line, 90, 4, '60000000-0000-0000-0000-000000005503', 'scratches');
    raise exception 'wrong QC total accepted';
  exception when others then assert sqlerrm like '%add up to 95%', sqlerrm;
  end;
  begin
    perform public.qc_receipt_line(v_line, 95, 0, '60000000-0000-0000-0000-000000005502', null);
    raise exception 'accepted into Rejected';
  exception when others then assert sqlerrm like '%saleable or production%', sqlerrm;
  end;
  perform public.qc_receipt_line(v_line, 92, 3, '60000000-0000-0000-0000-000000005503', 'scratches');
  -- line 2 arrives in full and passes
  select id into v_l2 from public.supply_order_lines where order_id = v_o and line_no = 2;
  perform public.receive_supply_order(v_o, '60000000-0000-0000-0000-000000005501', current_date, null, null, null,
          jsonb_build_array(jsonb_build_object('order_line_id', v_l2, 'received', 10)));
  perform public.qc_receipt_line((select id from public.goods_receipt_lines where order_line_id = v_l2),
          10, 0, '60000000-0000-0000-0000-000000005503', null);
end $$;
reset role;

do $$
declare v_o uuid := (select v from w5 where k = 'po');
begin
  assert (select sum(qty) from public.stock_movements where product_id = '30000000-0000-0000-0000-000000005501'
           and warehouse_id = '60000000-0000-0000-0000-000000005503') = 92, '92 in Sangamner';
  assert (select sum(qty) from public.stock_movements where product_id = '30000000-0000-0000-0000-000000005501'
           and warehouse_id = '60000000-0000-0000-0000-000000005502') = 6, '3 damaged + 3 rejected';
  assert (select coalesce(sum(qty), 0) from public.stock_movements where product_id = '30000000-0000-0000-0000-000000005501'
           and warehouse_id = '60000000-0000-0000-0000-000000005501') = 0, 'QC hold empty';
  assert (select purchase_cost from public.products where id = '30000000-0000-0000-0000-000000005501') = 312.5, 'cost price set';
  assert (select purchase_cost from public.products where id = '30000000-0000-0000-0000-000000005502') = 500, 'finished good cost 40 x 12.5';
  assert public.product_available('30000000-0000-0000-0000-000000005502') = 10, 'finished goods now available';
  assert (select status from public.supply_orders where id = v_o) = 'received', 'received: every line settled (incl. 2 short)';
  assert (select count(*) from public.batch_stock where product_id = '30000000-0000-0000-0000-000000005501' and qty <> 0) = 2,
    'batch in Sangamner and Rejected';
end $$;

-- ---------- 7. Who sees what ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$
begin
  assert (select count(*) from public.supply_orders) = 0, 'billing does not see purchase orders';
  assert (select count(*) from public.stock_batches) = 0, 'billing does not see batches';
  begin
    perform public.save_supply_order(null, '70000000-0000-0000-0000-000000005501', 'INR', null, null, null,
             null, null, null, null, null, null, null, null,
             '[{"product_id":"30000000-0000-0000-0000-000000005501","qty":1,"unit_price":1}]');
    raise exception 'billing made a purchase order';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- Leave Apex's settings as they were (later tests expect the switch off)
update public.company_settings set supply_chain = null;
\echo 'w5 supply chain: all passed'
