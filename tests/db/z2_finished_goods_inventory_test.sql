-- =============================================================================
-- z2: inventory shows finished goods only (0076)
-- Packaging pieces, parts and consumables are not in the catalogue, the stock
-- list (product_stock) or the stock value, but their stock is still kept and
-- read where it belongs (stock_on_hand, used by Packaging → Stock and packing).
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
update public.company_settings set supply_chain = true where tenant_id = 'a9e70000-0000-4000-8000-000000000001';

insert into public.products (id, name, brand_id, sku, purchase_cost, purchase_cost_mode, retailer_price, mrp, gst_rate, item_type)
select v.id::uuid, v.name, b.id, v.sku, v.cost, 'exclusive', v.price, v.price, 18, v.item_type
  from public.brands b,
       (values ('2f000000-0000-4000-8000-000000000001', 'Zeta Charger 20W', 'ZT-CHG-20', 50, 199, null),
               ('2f000000-0000-4000-8000-000000000002', 'Zeta Charger box', 'ZT-CHG-20-BOX', 5, 0, 'packaging'),
               ('2f000000-0000-4000-8000-000000000003', 'Zeta Charger bare unit', 'ZT-CHG-20-BARE', 40, 0, 'component'))
         as v(id, name, sku, cost, price, item_type)
 where b.tenant_id = 'a9e70000-0000-4000-8000-000000000001' and b.name = 'CONQRETE';

insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reason)
select v.id::uuid, w.id, 'opening', 100, v.cost, 'z2 opening'
  from (select id from public.warehouses where tenant_id = 'a9e70000-0000-4000-8000-000000000001' and purpose is null and is_active
           and (brand_id is null or brand_id = (select id from public.brands where tenant_id = 'a9e70000-0000-4000-8000-000000000001' and name = 'CONQRETE'))
         order by name limit 1) w,
       (values ('2f000000-0000-4000-8000-000000000001', 50), ('2f000000-0000-4000-8000-000000000002', 5), ('2f000000-0000-4000-8000-000000000003', 40)) as v(id, cost);

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
declare
  f uuid := '2f000000-0000-4000-8000-000000000001';
  pk uuid := '2f000000-0000-4000-8000-000000000002';
  pt uuid := '2f000000-0000-4000-8000-000000000003';
begin
  assert exists (select 1 from public.catalog where id = f), 'finished good in the catalogue';
  assert not exists (select 1 from public.catalog where id in (pk, pt)), 'packaging and parts not in the catalogue';
  assert (select count(*) from public.search_catalog(array['zeta'], 50)) = 1, 'search finds only the finished good';

  assert (select available from public.product_stock where product_id = f) = 100, 'finished good: 100 available';
  assert not exists (select 1 from public.product_stock where product_id in (pk, pt)), 'packaging and parts not in the stock list';
  assert not exists (select 1 from public.product_stock where product_id in (pk, pt) and is_low), 'no low-stock alert for packaging';

  assert (select stock_value from public.inventory_valuation where product_id = f) = 5000, 'finished good valued 100 x 50';
  assert not exists (select 1 from public.inventory_valuation where product_id in (pk, pt)), 'packaging and parts not in the stock value';

  assert (select sum(on_hand) from public.stock_on_hand where product_id = pk) = 100, 'packaging stock still kept (Packaging → Stock)';
  assert exists (select 1 from public.products where id = pk and item_type = 'packaging'), 'the office still reads the packaging product';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
