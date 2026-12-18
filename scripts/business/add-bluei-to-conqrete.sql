-- =============================================================================
-- Add BLUEI to CONQRETE CORP as a second, non-GST brand.
--
-- Asked by Jay 18 Dec 2026: CONQRETE CORP also sells BLUEI without GST, in the
-- same system, with the same brand switch Apex has (All brands · CONQRETE ·
-- BLUEI on invoices, stock, products, returns…). His choices:
--   - invoice series CBL/26-27/00001 (brand code CBL), apart from CQC and from
--     Apex's BL bills;
--   - all of Apex's active BLUEI products copied (names, SKUs, categories, HSN,
--     unit, MRP), GST 0%; sale price starts at what Apex pays for each product
--     and must be checked before the first BLUEI invoice; purchase cost 0;
--   - stock in the same Sangamner warehouse: it becomes shared (holds both
--     brands); stock, purchases, counts and reports stay split by brand;
--   - no supply chain for BLUEI (18 Dec 11:25): "I just want purchase price,
--     sale price". Bought through Purchases, priced by hand on the product;
--     kept out of orders abroad, packaging, costing, packing and transfers
--     (brands.supply_chain = false, migration 0068; skipped if 0068 is not in).
-- Everyone who works in CONQRETE CORP with access to CONQRETE gets BLUEI too.
--
-- No code or schema change is needed: a brand is non-GST when its products
-- carry 0% GST (invoice says INVOICE, no GSTIN, not in GST filing).
-- Run as the server (Supabase SQL editor / connector), staging first. Safe to
-- run twice: what already exists is left as it is.
-- =============================================================================
begin;

select set_config('app.tenant_id', 'cc000000-0000-4000-8000-0000000000cc', true);

-- Fixed id, the same on staging and production.
insert into public.brands (id, name, code)
values ('cc100000-0000-4000-8000-000000000002', 'BLUEI', 'CBL')
on conflict (id) do nothing;

-- No supply chain for BLUEI (needs migration 0068).
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'brands' and column_name = 'supply_chain') then
    execute 'update public.brands set supply_chain = false where id = ''cc100000-0000-4000-8000-000000000002''';
  end if;
end $$;

-- The Sangamner warehouse holds both brands from now on.
update public.warehouses set brand_id = null
 where id = 'cc300000-0000-4000-8000-000000000001' and brand_id is not null;

-- Categories and products from APEX TRADING CO.'s BLUEI brand.
insert into public.categories (name, brand_id, sort_order)
select c.name, 'cc100000-0000-4000-8000-000000000002', c.sort_order
  from public.categories c join public.brands b on b.id = c.brand_id
 where c.tenant_id = 'a9e70000-0000-4000-8000-000000000001' and b.name = 'BLUEI' and c.is_active
   and not exists (select 1 from public.categories n
                    where n.tenant_id = 'cc000000-0000-4000-8000-0000000000cc'
                      and n.brand_id = 'cc100000-0000-4000-8000-000000000002' and n.name = c.name);

insert into public.products (name, brand_id, sku, category_id, hsn_code, unit_code, purchase_cost, purchase_cost_mode,
                             retailer_price, retailer_price_mode, mrp, mrp_mode, gst_rate, default_warehouse_id)
select p.name, 'cc100000-0000-4000-8000-000000000002', p.sku,
       (select n.id from public.categories n
         where n.tenant_id = 'cc000000-0000-4000-8000-0000000000cc'
           and n.brand_id = 'cc100000-0000-4000-8000-000000000002' and n.name = c.name limit 1),
       p.hsn_code, p.unit_code, 0, 'exclusive', p.purchase_cost, p.purchase_cost_mode, p.mrp, p.mrp_mode, 0,
       'cc300000-0000-4000-8000-000000000001'
  from public.products p join public.brands b on b.id = p.brand_id
  left join public.categories c on c.id = p.category_id
 where p.tenant_id = 'a9e70000-0000-4000-8000-000000000001' and b.name = 'BLUEI' and p.is_active and p.item_type is null
   and not exists (select 1 from public.products q
                    where q.brand_id = 'cc100000-0000-4000-8000-000000000002' and lower(q.sku) = lower(p.sku));

-- Brand access: whoever can work with CONQRETE in this business gets BLUEI.
insert into public.profile_brands (user_id, brand_id)
select pb.user_id, 'cc100000-0000-4000-8000-000000000002'
  from public.profile_brands pb
  join public.tenant_members m on m.user_id = pb.user_id and m.tenant_id = 'cc000000-0000-4000-8000-0000000000cc' and m.is_active
 where pb.brand_id = 'cc100000-0000-4000-8000-000000000001'
on conflict do nothing;

-- Checks
do $$
declare v_missing int;
begin
  select count(*) into v_missing from public.products p join public.brands b on b.id = p.brand_id
   where p.tenant_id = 'a9e70000-0000-4000-8000-000000000001' and b.name = 'BLUEI' and p.is_active and p.item_type is null
     and not exists (select 1 from public.products q
                      where q.brand_id = 'cc100000-0000-4000-8000-000000000002' and lower(q.sku) = lower(p.sku));
  if v_missing > 0 or not exists (select 1 from public.products where brand_id = 'cc100000-0000-4000-8000-000000000002') then
    raise exception 'BLUEI products not copied (% missing)', v_missing;
  end if;
  if exists (select 1 from public.products where brand_id = 'cc100000-0000-4000-8000-000000000002' and gst_rate <> 0) then
    raise exception 'A BLUEI product carries GST';
  end if;
  if (select brand_id from public.warehouses where id = 'cc300000-0000-4000-8000-000000000001') is not null then
    raise exception 'Sangamner warehouse is not shared';
  end if;
  if not exists (select 1 from public.profile_brands where brand_id = 'cc100000-0000-4000-8000-000000000002') then
    raise exception 'Nobody has access to BLUEI';
  end if;
end $$;

commit;
