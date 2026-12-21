-- =============================================================================
-- w9e: a brand kept out of the supply chain (0068)
-- With the supply chain on, a brand with supply_chain = false cannot enter
-- orders abroad, packaging, BOM, planning sheet, packing, transfers or
-- quotations, but is bought through Purchases and priced by hand as before.
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
update public.company_settings set supply_chain = true where tenant_id = 'a9e70000-0000-4000-8000-000000000001';

insert into public.brands (id, name, code, supply_chain) values ('9e000000-0000-4000-8000-000000000001', 'PLAINBRAND', 'PB', false);
insert into public.profile_brands (user_id, brand_id)
select id, '9e000000-0000-4000-8000-000000000001' from public.profiles where id in ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');
insert into public.warehouses (id, name, brand_id) values ('9e300000-0000-4000-8000-000000000001', 'Plain Godown', null);
insert into public.products (id, name, brand_id, sku, purchase_cost, retailer_price, mrp, gst_rate) values
  ('9e500000-0000-4000-8000-000000000001', 'Plain Fan', '9e000000-0000-4000-8000-000000000001', 'PB-FAN-1', 0, 0, 999, 0);
insert into public.suppliers (id, name) values ('9e700000-0000-4000-8000-000000000001', 'Plain Supplier');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin (0075: packaging)
set role authenticated;
do $$
declare v_p uuid := '9e500000-0000-4000-8000-000000000001'; v_pur uuid;
begin
  begin perform public.save_rfq(null, v_p, 100, null, null); raise exception 'quotation accepted';
  exception when sqlstate 'P0001' then assert sqlerrm like 'PLAINBRAND is not in the supply chain%', sqlerrm; end;
  begin perform public.save_packaging_project(null, v_p, 'x', null, null, null); raise exception 'packaging accepted';
  exception when sqlstate 'P0001' then assert sqlerrm like 'PLAINBRAND is not in the supply chain%', sqlerrm; end;
  begin perform public.save_bom('30000000-0000-0000-0000-000000005901', jsonb_build_array(jsonb_build_object('component_id', v_p, 'qty_per_unit', 1)));
    raise exception 'part of another brand accepted';
  exception when sqlstate 'P0001' then null; end;
  begin perform public.save_product_costing(v_p, 'INR', 100, 1, 0, 0, 0, 20, null); raise exception 'planning sheet accepted';
  exception when sqlstate 'P0001' then null; end;
  begin
    perform public.save_supply_order(null, '9e700000-0000-4000-8000-000000000001', 'INR', 1, current_date, 'test', '9e300000-0000-4000-8000-000000000001',
      current_date, null, null, null, null, 0, null, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 10, 'unit_price', 50)));
    raise exception 'order abroad accepted';
  exception when sqlstate 'P0001' then null; end;

  -- Purchases work as before, with the price typed in
  v_pur := public.save_purchase(null, '9e700000-0000-4000-8000-000000000001', '9e300000-0000-4000-8000-000000000001', current_date, null, 30, 0, 'plain buy',
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 10, 'unit_cost', 120, 'cost_mode', 'exclusive', 'discount_pct', 0)));
  perform public.receive_purchase(v_pur, 'PB-BILL-1', current_date);
  assert (select sum(qty) from public.stock_movements where product_id = v_p) = 10, 'bought through Purchases';
end $$;
reset role;

-- The brand switched back on: the supply chain accepts it again
update public.brands set supply_chain = true where id = '9e000000-0000-4000-8000-000000000001';
set role authenticated;
do $$ begin
  perform public.save_rfq(null, '9e500000-0000-4000-8000-000000000001', 100, null, null);
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
update public.company_settings set supply_chain = null where tenant_id = 'a9e70000-0000-4000-8000-000000000001';
\echo 'w9e brand out of the supply chain: all passed'
