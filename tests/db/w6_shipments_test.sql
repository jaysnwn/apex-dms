-- =============================================================================
-- 0057 tests: supply chain step 2 (shipments and landed cost)
--   1. switched off: nothing works
--   2. one shipment carries lines of two purchase orders (RMB and USD); part of
--      a line can stay behind; over-shipping refused
--   3. costs: freight (USD, by volume), customs duty (by value), CHA (by qty),
--      import IGST recorded but not spread; landed cost per unit
--   4. steps forward only; "delivered" only by receiving the last unit
--   5. receipt against the shipment: batches carry the landed cost; more than
--      the shipment carries refused; the rest of a line received without it
--   6. a cost changes -> batches re-costed; QC sets the product cost
--   7. costs final: refused with estimates; batches actual; locked; only a
--      Super Admin reopens
--   8. stock value uses the batch cost; billing sees nothing
-- Runs in the APEX TRADING CO. test tenant with users of m0
-- (Super Admin 01, Manager 02, Billing 03, Warehouse 04).
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '', false);

create temp table w6 (k text primary key, v uuid);
grant all on w6 to authenticated;

-- Fixtures (as the server)
insert into public.suppliers (id, name, country, currency, supplier_kind)
values ('70000000-0000-0000-0000-000000005701', 'Dongguan Cable Co.', 'China', 'CNY', 'china'),
       ('70000000-0000-0000-0000-000000005702', 'Ningbo Audio Ltd.', 'China', 'USD', 'china'),
       ('70000000-0000-0000-0000-000000005703', 'Seahorse Freight', 'India', 'INR', 'freight');
insert into public.warehouses (id, name, brand_id, purpose, site)
select '60000000-0000-0000-0000-000000005701', 'Mundra QC hold', id, 'qc_hold', 'Mundra' from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';
insert into public.warehouses (id, name, brand_id, purpose, site)
select '60000000-0000-0000-0000-000000005702', 'Mundra Rejected', id, 'rejected', 'Mundra' from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';
insert into public.warehouses (id, name, brand_id, site)
select '60000000-0000-0000-0000-000000005703', 'Mundra Store', id, 'Mundra' from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';
insert into public.products (id, name, brand_id, sku, purchase_cost, purchase_cost_mode, retailer_price, mrp, gst_rate, item_type)
select '30000000-0000-0000-0000-000000005701', 'Type-C cable (bare)', id, 'CQ-TC1', 0, 'exclusive', 0, 0, 18, 'component'
  from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';
insert into public.products (id, name, brand_id, sku, purchase_cost, purchase_cost_mode, retailer_price, mrp, gst_rate)
select '30000000-0000-0000-0000-000000005702', 'TWS earbuds', id, 'CQ-TWS', 0, 'exclusive', 999, 1999, 18
  from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';

-- ---------- 1. Switched off ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
begin
  perform public.save_shipment(null, 'sea', null, null, null, null, null, null, null, null, null, null, '[]');
  raise exception 'worked while off';
exception when insufficient_privilege then null;
end $$;
reset role;
update public.company_settings set supply_chain = true;

-- Two approved purchase orders: RMB (A 100 x 25, B 50 x 40) at 12.5 and USD (B 20 x 5) at 84
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
declare v1 uuid; v2 uuid;
begin
  v1 := public.save_supply_order(null, '70000000-0000-0000-0000-000000005701', 'CNY', 12.5, current_date, 'bank',
          '60000000-0000-0000-0000-000000005701', current_date, null, null, null, null, null, null,
          '[{"product_id":"30000000-0000-0000-0000-000000005701","qty":100,"unit_price":25},
            {"product_id":"30000000-0000-0000-0000-000000005702","qty":50,"unit_price":40}]');
  v2 := public.save_supply_order(null, '70000000-0000-0000-0000-000000005702', 'USD', 84, current_date, 'bank',
          '60000000-0000-0000-0000-000000005701', current_date, null, null, null, null, null, null,
          '[{"product_id":"30000000-0000-0000-0000-000000005702","qty":20,"unit_price":5}]');
  perform public.move_supply_order(v1, 'submit');
  perform public.move_supply_order(v2, 'submit');
  insert into w6 values ('po1', v1), ('po2', v2),
    ('a',  (select id from public.supply_order_lines where order_id = v1 and line_no = 1)),
    ('b1', (select id from public.supply_order_lines where order_id = v1 and line_no = 2)),
    ('b2', (select id from public.supply_order_lines where order_id = v2 and line_no = 1));
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
begin
  perform public.move_supply_order((select v from w6 where k = 'po1'), 'approve');
  perform public.move_supply_order((select v from w6 where k = 'po2'), 'approve');
end $$;
reset role;

-- ---------- 2. Shipment over two orders ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
declare v_s uuid; v_a uuid := (select v from w6 where k = 'a'); v_b1 uuid := (select v from w6 where k = 'b1'); v_b2 uuid := (select v from w6 where k = 'b2');
begin
  begin
    perform public.save_shipment(null, 'sea', null, null, null, null, null, null, null, null, null, null,
            jsonb_build_array(jsonb_build_object('order_line_id', v_a, 'qty', 101)));
    raise exception 'over-shipped';
  exception when others then assert sqlerrm like '%only 100 still to ship%', sqlerrm;
  end;
  v_s := public.save_shipment(null, 'sea', '70000000-0000-0000-0000-000000005703', 'COSU1234567', 'msku1234567',
           'Shenzhen (Yantian)', 'Mundra', current_date, current_date + 25, null, null, null,
           jsonb_build_array(
             jsonb_build_object('order_line_id', v_a,  'qty', 100, 'weight_kg', 200, 'volume_cbm', 1.0),
             jsonb_build_object('order_line_id', v_b1, 'qty', 40,  'weight_kg', 100, 'volume_cbm', 0.5),
             jsonb_build_object('order_line_id', v_b2, 'qty', 20,  'weight_kg', 50,  'volume_cbm', 0.5)));
  insert into w6 values ('shp', v_s);
  assert (select shipment_no like '%/SHP/%' and status = 'planned' and container_no = 'MSKU1234567'
            from public.shipments where id = v_s), 'shipment made, container upper case';
  assert public.order_line_unshipped(v_b1) = 10, '10 of B on PO1 still to ship';
  begin
    perform public.save_shipment(null, 'air', null, null, null, null, null, null, null, null, null, null,
            jsonb_build_array(jsonb_build_object('order_line_id', v_a, 'qty', 1)));
    raise exception 'shipped twice';
  exception when others then assert sqlerrm like '%only 0 still to ship%', sqlerrm;
  end;
end $$;
reset role;

-- ---------- 3. Costs and landed cost ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_s uuid := (select v from w6 where k = 'shp'); v_cha uuid; r record;
begin
  -- freight USD 500 x 84 = 42,000 (by volume, the default); duty 11,930 (value); CHA 1,600 (qty); IGST 12,000 (not spread)
  insert into w6 values ('freight', public.save_shipment_cost(null, v_s, 'freight', '70000000-0000-0000-0000-000000005703', 'SF/889', current_date,
                                     'USD', 500, 84, null, true, 'quote'));
  insert into w6 values ('duty', public.save_shipment_cost(null, v_s, 'customs_duty', null, null, null, 'INR', 11930, null, null, true, null));
  v_cha := public.save_shipment_cost(null, v_s, 'cha', null, null, null, 'INR', 1600, null, 'qty', true, null);
  insert into w6 values ('cha', v_cha);
  perform public.save_shipment_cost(null, v_s, 'import_igst', null, null, null, 'INR', 12000, null, 'value', false, null);
  assert (select amount_inr = 42000 and basis = 'volume' from public.shipment_costs where id = (select v from w6 where k = 'freight')), 'freight in rupees, by volume';
  assert (select basis is null from public.shipment_costs where cost_type = 'import_igst' and shipment_id = v_s), 'IGST not spread';
  -- A: 31,250 + 21,000 + 6,250 + 1,000 = 59,500 -> 595.00; B1: 20,000 + 10,500 + 4,000 + 400 -> 872.50; B2: 8,400 + 10,500 + 1,680 + 200 -> 1,039
  for r in select * from public.shipment_allocation(v_s) loop
    if r.order_line_id = (select v from w6 where k = 'a') then
      assert r.goods_unit = 312.5 and r.extra_inr = 28250 and r.landed_unit = 595, 'A landed ' || r.landed_unit;
      assert (r.breakdown ->> 'freight')::numeric = 21000 and (r.breakdown ->> 'customs_duty')::numeric = 6250, 'A breakdown ' || r.breakdown;
    elsif r.order_line_id = (select v from w6 where k = 'b1') then
      assert r.landed_unit = 872.5, 'B1 landed ' || r.landed_unit;
    else
      assert r.goods_unit = 420 and r.landed_unit = 1039, 'B2 landed ' || r.landed_unit;
    end if;
  end loop;
  assert (select sum(extra_inr) from public.shipment_allocation(v_s)) = 55530, 'all spread costs spread, IGST left out';
  assert not exists (select 1 from public.shipment_cost_basis(v_s) where basis_used is distinct from basis), 'no fallback';
end $$;
reset role;

-- ---------- 4. Steps ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_s uuid := (select v from w6 where k = 'shp');
begin
  perform public.move_shipment(v_s, 'in_transit', current_date, null);
  perform public.move_shipment(v_s, 'cleared', current_date, 'BOE cleared');
  begin
    perform public.move_shipment(v_s, 'at_port', current_date, null);
    raise exception 'went backwards';
  exception when others then assert sqlerrm like '%already past%', sqlerrm;
  end;
  begin
    perform public.move_shipment(v_s, 'delivered', current_date, null);
    raise exception 'delivered by hand';
  exception when others then assert sqlerrm like '%Unknown step%', sqlerrm;
  end;
  assert (select status = 'cleared' and shipped_on = current_date and cleared_on = current_date from public.shipments where id = v_s), 'cleared';
end $$;
reset role;

-- ---------- 5. Receive against the shipment (warehouse) ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);
set role authenticated;
do $$
declare v_s uuid := (select v from w6 where k = 'shp'); v_po1 uuid := (select v from w6 where k = 'po1');
        v_a uuid := (select v from w6 where k = 'a'); v_b1 uuid := (select v from w6 where k = 'b1');
begin
  begin
    perform public.receive_supply_order(v_po1, '60000000-0000-0000-0000-000000005701', current_date, null, null, null,
            jsonb_build_array(jsonb_build_object('order_line_id', v_b1, 'received', 41)), v_s);
    raise exception 'received more than the shipment carries';
  exception when others then assert sqlerrm like '%carries only 40 more%', sqlerrm;
  end;
  insert into w6 values ('grn1', public.receive_supply_order(v_po1, '60000000-0000-0000-0000-000000005701', current_date, 'GJ12AB1', 'VRL', null,
            jsonb_build_array(jsonb_build_object('order_line_id', v_a, 'received', 100, 'damaged', 2),
                              jsonb_build_object('order_line_id', v_b1, 'received', 40)), v_s));
  assert (select unit_cost = 595 and goods_cost = 312.5 and landed_cost = 282.5 and cost_status = 'estimated' and shipment_id = v_s
            from public.stock_batches where product_id = '30000000-0000-0000-0000-000000005701'), 'A batch landed 595';
  assert (select unit_cost from public.stock_batches b join public.goods_receipt_lines g on g.batch_id = b.id
           where g.order_line_id = v_b1) = 872.5, 'B1 batch landed 872.50';
  assert (select status from public.shipments where id = v_s) = 'cleared', 'not delivered while PO2 is still out';
  -- the 10 of B left in China come later, without the shipment: goods cost only
  perform public.receive_supply_order(v_po1, '60000000-0000-0000-0000-000000005701', current_date, null, null, null,
          jsonb_build_array(jsonb_build_object('order_line_id', v_b1, 'received', 10)));
  assert (select b.unit_cost = 500 and b.shipment_id is null from public.stock_batches b
            join public.goods_receipt_lines g on g.batch_id = b.id join public.goods_receipts r on r.id = g.receipt_id
           where g.order_line_id = v_b1 and r.shipment_id is null), 'without a shipment: 40 x 12.5';
  insert into w6 values ('grn2', public.receive_supply_order((select v from w6 where k = 'po2'), '60000000-0000-0000-0000-000000005701', current_date, null, null, null,
            jsonb_build_array(jsonb_build_object('order_line_id', (select v from w6 where k = 'b2'), 'received', 20)), v_s));
  assert (select status = 'delivered' and delivered_on = current_date from public.shipments where id = v_s), 'delivered with the last unit';
  begin
    perform public.receive_supply_order(v_po1, '60000000-0000-0000-0000-000000005701', current_date, null, null, null,
            jsonb_build_array(jsonb_build_object('order_line_id', v_b1, 'received', 1)), v_s);
    raise exception 'received on a delivered shipment';
  exception when others then assert sqlerrm like '%still on its way%' or sqlerrm like '%still open%', sqlerrm;
  end;
  -- QC: A 98 good units pass -> product cost 595
  perform public.qc_receipt_line((select g.id from public.goods_receipt_lines g where g.receipt_id = (select v from w6 where k = 'grn1') and g.order_line_id = v_a),
          98, 0, '60000000-0000-0000-0000-000000005703', null);
end $$;
reset role;
do $$ begin
  assert (select purchase_cost from public.products where id = '30000000-0000-0000-0000-000000005701') = 595, 'product cost = landed';
end $$;

-- ---------- 6. A cost changes: batches re-costed, product follows ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_s uuid := (select v from w6 where k = 'shp');
begin
  -- CHA bill comes in at 2,400: A gets 1,500 of it -> 600.00
  perform public.save_shipment_cost((select v from w6 where k = 'cha'), null, 'cha', null, 'CHA/77', current_date, 'INR', 2400, null, 'qty', false, null);
  assert (select unit_cost from public.stock_batches where product_id = '30000000-0000-0000-0000-000000005701') = 600, 'A re-costed to 600';
  -- weights can still change after receipt; quantities cannot
  begin
    perform public.save_shipment(v_s, 'sea', null, null, null, null, null, null, null, null, null, null,
            jsonb_build_array(jsonb_build_object('order_line_id', (select v from w6 where k = 'a'), 'qty', 90)));
    raise exception 'changed contents after receipt';
  exception when others then assert sqlerrm like '%only weights and volumes%', sqlerrm;
  end;
end $$;
reset role;
do $$ begin
  assert (select purchase_cost from public.products where id = '30000000-0000-0000-0000-000000005701') = 600, 'product cost followed';
end $$;

-- ---------- 7. Costs final ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_s uuid := (select v from w6 where k = 'shp');
begin
  begin
    perform public.finalize_shipment_costs(v_s, true, null);
    raise exception 'finalised with estimates';
  exception when others then assert sqlerrm like '%still estimates%', sqlerrm;
  end;
  perform public.save_shipment_cost((select v from w6 where k = 'freight'), null, 'freight', '70000000-0000-0000-0000-000000005703', 'SF/889', current_date,
          'USD', 500, 84, 'volume', false, null);
  perform public.save_shipment_cost((select v from w6 where k = 'duty'), null, 'customs_duty', null, 'BE 1234567', current_date,
          'INR', 11930, null, 'value', false, null);
  perform public.finalize_shipment_costs(v_s, true, null);
  assert (select costs_final from public.shipments where id = v_s), 'final';
  assert not exists (select 1 from public.stock_batches where shipment_id = v_s and cost_status <> 'actual'), 'batches actual';
  begin
    perform public.save_shipment_cost(null, v_s, 'other', null, null, null, 'INR', 100, null, null, false, null);
    raise exception 'cost added after final';
  exception when others then assert sqlerrm like '%Costs are final%', sqlerrm;
  end;
  begin
    perform public.finalize_shipment_costs(v_s, false, 'late bill');
    raise exception 'manager reopened';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
declare v_s uuid := (select v from w6 where k = 'shp');
begin
  perform public.finalize_shipment_costs(v_s, false, 'late port bill');
  assert not exists (select 1 from public.stock_batches where shipment_id = v_s and cost_status <> 'estimated'), 'back to estimated';
  perform public.save_shipment_cost(null, v_s, 'port', null, 'PT/1', current_date, 'INR', 0, null, null, false, 'waived');
  perform public.finalize_shipment_costs(v_s, true, 'all bills in');
  assert (select count(*) from public.shipment_events where shipment_id = v_s and status in ('costs_final', 'costs_reopened')) = 3, 'trail';
  begin
    perform public.cancel_shipment(v_s, 'test');
    raise exception 'cancelled with receipts';
  exception when others then assert sqlerrm like '%received against%', sqlerrm;
  end;
end $$;
reset role;

-- ---------- 8. Stock value and who sees what ----------
do $$
begin
  -- A: 98 + 2 damaged came in at the batch cost 600
  -- (0076: a part is not in the finished-goods stock value; its batch carries the cost)
  assert (select max(unit_cost) from public.stock_batches where product_id = '30000000-0000-0000-0000-000000005701' and shipment_id is not null) = 600, 'valued at landed cost';
  assert not exists (select 1 from public.inventory_valuation where product_id = '30000000-0000-0000-0000-000000005701'), 'a part is not in the stock value';
  assert (select count(*) from public.batch_stock where shipment_no is not null and goods_cost is not null) >= 3, 'batch view shows the split';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$
begin
  assert (select count(*) from public.shipments) = 0, 'billing does not see shipments';
  assert (select count(*) from public.shipment_costs) = 0, 'billing does not see costs';
  assert (select count(*) from public.shipment_allocation((select v from w6 where k = 'shp'))) = 0, 'billing gets no allocation';
  begin
    perform public.save_shipment_cost(null, (select v from w6 where k = 'shp'), 'other', null, null, null, 'INR', 1, null, null, true, null);
    raise exception 'billing entered a cost';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- Leave Apex's settings as they were
update public.company_settings set supply_chain = null;
\echo 'w6 shipments and landed cost: all passed'
