-- =============================================================================
-- 0060 tests: product costing (BOM, packing jobs, transfers, cost sheet, price)
-- Builds on w8: product 65W GaN charger (…5901) has a packaging project with
-- the Retail box (approved) and the Warranty card (…5903) as pieces.
--   1. switched off: nothing works
--   2. bill of materials: parts only, not finished goods or its packaging pieces
--   3. planning sheet: office only
--   4. packing: oldest batch first, unbatched stock at cost price, cost split
--      goods / import / packaging / labour; not enough stock refused
--   5. transfer: batches sent, in transit, received (some damaged), freight
--      shared by cartons re-costs the received batches and the product cost
--   6. sale price from cost + margin, in the product's price mode
--   7. packing cannot be undone once moved; a transfer on the way can be
--   8. who sees and does what
-- Users of m0: Super Admin 01, Manager 02, Billing 03, Warehouse 04.
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '', false);

create temp table w9 (k text primary key, v uuid);
grant all on w9 to authenticated;

-- Fixtures (server context): the bare unit, two batches of it, boxes and cards
-- in Pune Packing (from w8), a selling warehouse and its Rejected one.
insert into public.products (id, name, brand_id, sku, purchase_cost, purchase_cost_mode, retailer_price, mrp, gst_rate, item_type)
select '30000000-0000-0000-0000-000000006001', '65W GaN unit (bare)', id, 'CQ-GAN65-UNIT', 0, 'exclusive', 0, 0, 18, 'component'
  from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';
insert into public.warehouses (id, name, brand_id, purpose, site)
select v.id::uuid, v.name, b.id, v.purpose, 'Nashik' from public.brands b,
       (values ('60000000-0000-0000-0000-000000006001', 'Nashik Store', null),
               ('60000000-0000-0000-0000-000000006002', 'Nashik Rejected', 'rejected'),
               ('60000000-0000-0000-0000-000000006003', 'Pune Rejected', 'rejected')) as v(id, name, purpose)
 where b.name = 'CONQRETE' and b.tenant_id = 'a9e70000-0000-4000-8000-000000000001';
update public.warehouses set site = 'Pune' where id = '60000000-0000-0000-0000-000000006003';
insert into public.stock_batches (id, batch_no, product_id, source_type, unit_cost, goods_cost, landed_cost, cost_status, received_on)
values ('50000000-0000-0000-0000-000000006001', 'T-LOT-1', '30000000-0000-0000-0000-000000006001', 'other', 400, 300, 100, 'actual', current_date - 20),
       ('50000000-0000-0000-0000-000000006002', 'T-LOT-2', '30000000-0000-0000-0000-000000006001', 'other', 420, 320, 100, 'actual', current_date - 10),
       ('50000000-0000-0000-0000-000000006003', 'T-LOT-3', (select product_id from public.packaging_items where name = 'Retail box' and status = 'active' limit 1),
        'other', 6.4, null, null, 'actual', current_date - 5);
insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reason, batch_id)
values ('30000000-0000-0000-0000-000000006001', '60000000-0000-0000-0000-000000005901', 'stock_in', 100, 400, 'test', '50000000-0000-0000-0000-000000006001'),
       ('30000000-0000-0000-0000-000000006001', '60000000-0000-0000-0000-000000005901', 'stock_in', 100, 420, 'test', '50000000-0000-0000-0000-000000006002'),
       ((select product_id from public.packaging_items where name = 'Retail box' and status = 'active' limit 1),
        '60000000-0000-0000-0000-000000005901', 'stock_in', 200, 6.4, 'test', '50000000-0000-0000-0000-000000006003');
update public.products set purchase_cost = 0.8, purchase_cost_mode = 'exclusive' where id = '30000000-0000-0000-0000-000000005903';
insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reason)
values ('30000000-0000-0000-0000-000000005903', '60000000-0000-0000-0000-000000005901', 'opening', 200, 'test opening');

-- ---------- 1. Switched off ----------
update public.company_settings set supply_chain = null;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
begin
  perform public.record_packing('30000000-0000-0000-0000-000000005901', '60000000-0000-0000-0000-000000005901', current_date, 1, 0, null);
  raise exception 'worked while off';
exception when insufficient_privilege then null;
end $$;
reset role;
update public.company_settings set supply_chain = true;

-- ---------- 2–3. BOM and planning sheet ----------
-- 0075: packaging pieces are seen by Super Admins only, so the BOM with its box
-- and card is checked as the Super Admin.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
begin
  begin
    perform public.save_bom('30000000-0000-0000-0000-000000005901', '[{"component_id":"30000000-0000-0000-0000-000000005901","qty_per_unit":1}]');
    raise exception 'finished good as its own part';
  exception when others then assert sqlerrm like '%cannot be a finished product%' or sqlerrm like '%violates check%', sqlerrm;
  end;
  begin
    perform public.save_bom('30000000-0000-0000-0000-000000005901', '[{"component_id":"30000000-0000-0000-0000-000000005903","qty_per_unit":1}]');
    raise exception 'packaging piece as a part';
  exception when others then assert sqlerrm like '%already a packaging piece%', sqlerrm;
  end;
  perform public.save_bom('30000000-0000-0000-0000-000000005901', '[{"component_id":"30000000-0000-0000-0000-000000006001","qty_per_unit":1}]');
  assert (select count(*) from public.product_bom where product_id = '30000000-0000-0000-0000-000000005901') = 3, 'unit + box + card';
  perform public.save_product_costing('30000000-0000-0000-0000-000000005901', 'CNY', 32, 12.5, 100, 2, 6, 20, 'test plan');
  assert (select plan_rate = 12.5 and labour_per_unit = 2 and margin_pct = 20 from public.product_costing
           where product_id = '30000000-0000-0000-0000-000000005901'), 'plan saved';
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);  -- warehouse
set role authenticated;
do $$
begin
  begin
    perform public.save_product_costing('30000000-0000-0000-0000-000000005901', 'INR', 1, null, 0, 0, 0, 10, null);
    raise exception 'warehouse planned';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from public.product_costing) = 0, 'warehouse sees no planning sheet';
end $$;
reset role;

-- ---------- 4. Packing ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin packs (0075)
set role authenticated;
do $$
declare v_j uuid; r record;
begin
  begin
    perform public.record_packing('30000000-0000-0000-0000-000000005901', '60000000-0000-0000-0000-000000005901', current_date, 300, null, null);
    raise exception 'packed more than the units in stock';
  exception when others then assert sqlerrm like 'Not enough in Pune Packing for 300:%65W GaN unit (bare): 200 there, 300 needed%' and sqlerrm like '%Generic warranty card: 200 there%', sqlerrm;
  end;
  begin
    perform public.record_packing('30000000-0000-0000-0000-000000005901', '60000000-0000-0000-0000-000000006001', current_date, 10, null, null);
    raise exception 'packed in a selling warehouse';
  exception when others then assert sqlerrm like '%packing / production warehouse%', sqlerrm;
  end;
  -- labour from the planning sheet (2 per unit)
  v_j := public.record_packing('30000000-0000-0000-0000-000000005901', '60000000-0000-0000-0000-000000005901', current_date, 150, null, 'test');
  select * into r from public.packing_jobs where id = v_j;
  -- units: 100 @ 400 (300 goods + 100 import) + 50 @ 420 (320 + 100) = 46,000 goods + 15,000 import
  -- packaging: 150 boxes @ 6.40 + 150 cards @ 0.80 = 1,080; labour 2
  assert r.labour_per_unit = 2, 'labour from plan';
  assert r.unit_cost = round((61000 + 1080) / 150.0 + 2, 4), format('unit cost %s', r.unit_cost);
  assert (r.cost_parts ->> 'goods')::numeric = round(46000 / 150.0, 4) and (r.cost_parts ->> 'import')::numeric = 100
     and (r.cost_parts ->> 'packaging')::numeric = 7.2 and (r.cost_parts ->> 'labour')::numeric = 2, format('parts %s', r.cost_parts);
  assert (select count(*) from public.packing_job_lines where job_id = v_j and component_id = '30000000-0000-0000-0000-000000006001') = 2, 'two unit batches, oldest first';
  assert (select qty from public.packing_job_lines where job_id = v_j and batch_id = '50000000-0000-0000-0000-000000006001') = 100, 'oldest batch emptied first';
  assert (select batch_id is null and unit_cost = 0.8 from public.packing_job_lines where job_id = v_j and component_id = '30000000-0000-0000-0000-000000005903'),
    'unbatched cards at cost price';
  insert into w9 values ('job', v_j), ('fin', r.batch_id);
end $$;
reset role;
do $$ begin
  assert (select purchase_cost from public.products where id = '30000000-0000-0000-0000-000000005901') = round((61000 + 1080) / 150.0 + 2, 2), 'product cost follows packing';
  assert (select qty from public.batch_stock where batch_id = (select v from w9 where k = 'fin') and warehouse_id = '60000000-0000-0000-0000-000000005901') = 150, 'finished stock in packing';
end $$;

-- ---------- 5. Transfer ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);  -- warehouse sends
set role authenticated;
do $$
declare v_t uuid; v_fin uuid := (select v from w9 where k = 'fin');
begin
  begin
    perform public.send_transfer('60000000-0000-0000-0000-000000005901', '60000000-0000-0000-0000-000000006001', current_date, null, null, null, null,
      jsonb_build_array(jsonb_build_object('batch_id', v_fin, 'qty', 200, 'cartons', 10)));
    raise exception 'sent more than the batch has';
  exception when others then assert sqlerrm like '%only 150%', sqlerrm;
  end;
  begin
    perform public.send_transfer('60000000-0000-0000-0000-000000005901', '60000000-0000-0000-0000-000000006001', current_date, null, null, null, null,
      jsonb_build_array(jsonb_build_object('batch_id', v_fin, 'qty', 10, 'cartons', 0)));
    raise exception 'no cartons';
  exception when others then assert sqlerrm like '%cartons%', sqlerrm;
  end;
  v_t := public.send_transfer('60000000-0000-0000-0000-000000005901', '60000000-0000-0000-0000-000000006001', current_date, 'VRL', 'MH12AB1234', 'LR-1', null,
    jsonb_build_array(jsonb_build_object('batch_id', v_fin, 'qty', 100, 'cartons', 5),
                      jsonb_build_object('batch_id', v_fin, 'qty', 50, 'cartons', 3)));
  assert (select sum(qty) from public.stock_in_transit where transfer_id = v_t) = 150, 'on the way';
  begin
    perform public.set_transfer_freight(v_t, 800, null, null);
    raise exception 'warehouse set freight';
  exception when insufficient_privilege then null;
  end;
  perform public.receive_transfer(v_t, current_date, (select jsonb_agg(jsonb_build_object('line_id', id,
      'received', case line_no when 1 then 100 else 45 end, 'damaged', case line_no when 1 then 0 else 5 end))
      from public.stock_transfer_lines where transfer_id = v_t));
  assert (select status from public.stock_transfers where id = v_t) = 'received', 'received';
  insert into w9 values ('trf', v_t);
end $$;
reset role;
do $$
declare v_t uuid := (select v from w9 where k = 'trf'); v_fin uuid := (select v from w9 where k = 'fin');
begin
  assert coalesce((select sum(qty) from public.batch_stock where batch_id = v_fin and warehouse_id = '60000000-0000-0000-0000-000000005901'), 0) = 0, 'left packing';
  assert (select sum(b.qty) from public.batch_stock b join public.stock_transfer_lines l on l.dest_batch_id = b.batch_id
           where l.transfer_id = v_t and b.warehouse_id = '60000000-0000-0000-0000-000000006001') = 145, '145 in the store';
  assert (select sum(b.qty) from public.batch_stock b join public.stock_transfer_lines l on l.dest_batch_id = b.batch_id
           where l.transfer_id = v_t and b.warehouse_id = '60000000-0000-0000-0000-000000006002') = 5, '5 damaged in Rejected';
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager: freight
set role authenticated;
do $$
declare v_t uuid := (select v from w9 where k = 'trf'); v_base numeric := round((61000 + 1080) / 150.0 + 2, 4); r record;
begin
  perform public.set_transfer_freight(v_t, 800, null, 'FB-1');
  -- 800 over 8 cartons = 100 a carton: line 1 (5 cartons, 100 units) 5.00 a unit, line 2 (3 cartons, 50 units) 6.00
  select b.unit_cost, b.cost_parts into r from public.stock_transfer_lines l join public.stock_batches b on b.id = l.dest_batch_id
   where l.transfer_id = v_t and l.line_no = 1;
  assert r.unit_cost = v_base + 5 and (r.cost_parts ->> 'freight')::numeric = 5 and (r.cost_parts ->> 'labour')::numeric = 2,
    format('line 1 %s %s', r.unit_cost, r.cost_parts);
  assert (select b.unit_cost from public.stock_transfer_lines l join public.stock_batches b on b.id = l.dest_batch_id
           where l.transfer_id = v_t and l.line_no = 2) = v_base + 6, 'line 2';
  assert (select purchase_cost from public.products where id = '30000000-0000-0000-0000-000000005901') in (round(v_base + 5, 2), round(v_base + 6, 2)),
    'product cost follows the received batch';
  -- correcting the freight re-costs
  perform public.set_transfer_freight(v_t, 400, null, 'FB-1');
  assert (select b.unit_cost from public.stock_transfer_lines l join public.stock_batches b on b.id = l.dest_batch_id
           where l.transfer_id = v_t and l.line_no = 1) = v_base + 2.5, 'freight corrected';
end $$;
reset role;

-- ---------- 6. Sale price ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v numeric;
begin
  v := public.apply_costing_price('30000000-0000-0000-0000-000000005901', 420, 20);
  assert v = 504, format('price %s', v);
  assert (select case when retailer_price_mode = 'inclusive' then retailer_price = 594.72 else retailer_price = 504 end
            from public.products where id = '30000000-0000-0000-0000-000000005901'), 'written in the product price mode';
  begin
    perform public.apply_costing_price('30000000-0000-0000-0000-000000005901', 0, 20);
    raise exception 'priced without cost';
  exception when others then assert sqlerrm like '%no cost%', sqlerrm;
  end;
end $$;
reset role;

-- ---------- 7. Undo rules ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin (0075: packing)
set role authenticated;
do $$
declare v_t2 uuid; v_j2 uuid; v_fin2 uuid;
begin
  begin
    perform public.cancel_packing((select v from w9 where k = 'job'), 'oops');
    raise exception 'cancelled a packing whose units moved';
  exception when others then assert sqlerrm like '%already moved%', sqlerrm;
  end;
  begin
    perform public.cancel_transfer((select v from w9 where k = 'trf'), 'oops');
    raise exception 'cancelled a received transfer';
  exception when others then assert sqlerrm like '%still on the way%', sqlerrm;
  end;
  v_j2 := public.record_packing('30000000-0000-0000-0000-000000005901', '60000000-0000-0000-0000-000000005901', current_date, 10, 3, null);
  v_fin2 := (select batch_id from public.packing_jobs where id = v_j2);
  v_t2 := public.send_transfer('60000000-0000-0000-0000-000000005901', '60000000-0000-0000-0000-000000006001', current_date, null, null, null, null,
    jsonb_build_array(jsonb_build_object('batch_id', v_fin2, 'qty', 10, 'cartons', 1)));
  perform public.cancel_transfer(v_t2, 'truck did not come');
  assert (select sum(qty) from public.stock_movements where batch_id = v_fin2 and warehouse_id = '60000000-0000-0000-0000-000000005901') = 10, 'back in packing';
  begin
    perform public.cancel_packing(v_j2, 'packed by mistake');
    raise exception 'cancelled after a transfer touched it';
  exception when others then assert sqlerrm like '%already moved%', sqlerrm;
  end;
  v_j2 := public.record_packing('30000000-0000-0000-0000-000000005901', '60000000-0000-0000-0000-000000005901', current_date, 5, 3, null);
  perform public.cancel_packing(v_j2, 'packed by mistake');
  assert (select status from public.packing_jobs where id = v_j2) = 'cancelled', 'untouched packing undone';
end $$;
reset role;

-- ---------- 8. Who sees what ----------
-- 0075: packing is for Super Admins only
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);  -- warehouse
set role authenticated;
do $$
begin
  assert (select count(*) from public.packing_jobs) = 0 and (select count(*) from public.packing_job_lines) = 0, 'warehouse sees no packing';
  begin
    perform public.record_packing('30000000-0000-0000-0000-000000005901', '60000000-0000-0000-0000-000000005901', current_date, 1, 0, null);
    raise exception 'warehouse packed';
  exception when insufficient_privilege then assert sqlerrm like 'Only a Super Admin can record or undo packing%', sqlerrm;
  end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
begin
  assert (select count(*) from public.packing_jobs) = 0, 'manager sees no packing';
  begin
    perform public.cancel_packing((select v from w9 where k = 'job'), 'manager undo');
    raise exception 'manager undid packing';
  exception when insufficient_privilege or sqlstate 'P0001' or sqlstate 'P0002' then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$
begin
  assert (select count(*) from public.packing_jobs) = 0 and (select count(*) from public.stock_transfers) = 0
     and (select count(*) from public.bom_lines) = 0 and (select count(*) from public.product_costing) = 0, 'billing sees none of it';
  begin
    perform public.record_packing('30000000-0000-0000-0000-000000005901', '60000000-0000-0000-0000-000000005901', current_date, 1, 0, null);
    raise exception 'billing packed';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------- 9. Packing labour and freight paid through Expenses ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);  -- warehouse
set role authenticated;
do $$
begin
  perform public.add_cost_expense_categories();
  raise exception 'warehouse added expense categories';
exception when insufficient_privilege then null;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
begin
  assert public.add_cost_expense_categories() = 2, 'two categories added';
  assert public.add_cost_expense_categories() = 0, 'adding again changes nothing';
  assert (select count(*) from public.expense_categories where in_product_cost) = 2, 'both are part of product cost';
  assert (select count(*) from public.expense_categories where name in ('Packing labour', 'Freight between warehouses') and receipt_required and approval_required) = 2, 'they need a receipt and approval';
end $$;
reset role;
-- Both locks are in place: two packings, or a packing and a transfer, of the same parts wait for each other.
do $$
begin
  assert (select prosrc from pg_proc where proname = 'record_packing') like '%for update%', 'packing locks its parts';
  assert (select prosrc from pg_proc where proname = 'send_transfer') like '%for update%', 'transfer locks its products';
end $$;
delete from public.expense_categories where in_product_cost;

update public.company_settings set supply_chain = null;
\echo 'w9 product costing: all passed'
