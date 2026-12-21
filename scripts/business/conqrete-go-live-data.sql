-- =============================================================================
-- CONQRETE CORP go-live data (Jay's questionnaire, 21 Dec 2026)
--
-- From the Sheet "CONQRETE go-live questionnaire" and Jay's chat answers:
--   - Product codes are Jay's own (CQ-C30-04 …), in CONQRETE CORP and in
--     APEX TRADING CO. (Apex matches CONQRETE's invoices to its products by
--     code). Names, sale prices (incl. GST) and MRPs from his sheet, CONQRETE
--     CORP only; Apex keeps its names and prices.
--   - Opening stock as on 01-Nov-2026: Sangamner (saleable) and Delhi (Rise,
--     Sonipat) = "Delhi Packing", not for sale, moved to Sangamner with a
--     stock transfer when it arrives. 27,000 units in all.
--   - Cost per unit without GST (GST on the printer's bills is claimed):
--     goods = factory price, already in rupees with duty;
--     import = import shipping; packaging = box + seal + warranty card +
--     master carton share (Modern Printers MP/26-27/551, 556, 567);
--     labour = "handling" (packing + transport to Sangamner).
--   - Leftover packaging as packaging stock at the bill rate, free pieces too,
--     at Delhi Packing (where the goods were packed).
--   - Monolith, Powerbolt 02, Powerbrick 01/02 stay, no stock. BLUEI later.
--   - First distributor: APEX TRADING CO., no credit. Apex's supplier
--     "CONQRETE" gets CONQRETE CORP's GSTIN, so Apex can make purchases from
--     CONQRETE's invoices.
--   - A Rejected warehouse at Sangamner, for units damaged on a transfer.
--
-- Run as the server (Supabase SQL editor / connector), staging first, live
-- only after "APPROVED FOR PRODUCTION". One transaction; it refuses to run a
-- second time (the opening batches carry the note 'GO-LIVE 01-11-2026').
-- =============================================================================
begin;

create temporary table golive_products (
  old_sku text, new_sku text, name text, price numeric, mrp numeric,
  sangamner numeric, delhi numeric,
  goods numeric, import numeric, packaging numeric, labour numeric
) on commit drop;

insert into golive_products values
  ('CQ-CHG-003',  'CQ-C30-04',   'Core 30',                      180,  649, 1000, 1000,  90.00,  0.00, 10.06, 10.00),
  ('CQ-CHG-001',  'CQ-PD45-03',  'Arc 45',                       375, 1099, 1986,   14, 156.22, 13.34, 16.95, 10.00),
  ('CQ-CHG-016',  'CQ-GAN65-01', 'GaN Ultra 65 Black',           455, 1499,  985,   15, 200.02, 13.34, 16.95, 10.00),
  ('CQ-CHG-017',  'CQ-GAN65-02', 'GaN Ultra 65 Orange',          455, 1499,  989,   11, 200.02, 13.34, 16.95, 10.00),
  ('CQ-CABL-014', 'CQ-C240-04',  'Powerline 240W',               300,  799,  998, 1002, 129.62, 10.00, 10.31, 10.00),
  ('CQ-CABL-013', 'CQ-C100-05',  'Powerline 100W',               240,  899,  998, 1002,  95.70, 10.00, 10.31, 10.00),
  ('CQ-CABL-015', 'CQ-4X24-06',  'Fusion 4X (240W)',             355, 1099,  994,    6, 154.68, 10.00, 11.13, 10.00),
  ('CQ-CABL-007', 'CQ-AM18-02',  'USB-A to Micro USB',            80,  349, 1950,   50,  27.00,  0.00,  6.58,  0.68),
  ('CQ-CABL-008', 'CQ-AC60-04',  'USB-A to Type-C',               90,  349, 4950,   50,  31.00,  0.00,  6.58,  0.68),
  ('CQ-CABL-006', 'CQ-AL20-05',  'USB-A to Lightning',           105,  499, 1950,   50,  38.00,  0.00,  6.58,  0.68),
  ('CQ-CABL-005', 'CQ-CC60-01',  'Type-C to Type-C',             110,  499, 4000,    0,  40.00,  0.00,  6.58,  0.68),
  ('CQ-CABL-004', 'CQ-CL20-03',  'Type-C to Lightning',          120,  499, 1950,   50,  47.00,  0.00,  6.58,  0.68),
  ('CQ-PB-012',   'CQ-PBA15',    'PowerBrick Air 10K (MagSafe)', 1199, 3999, 1000,    0, 790.00,  0.00, 15.50, 10.00);

create temporary table golive_packaging (
  sku text, name text, hsn text, rate numeric, left_over numeric
) on commit drop;

insert into golive_packaging values
  ('PKG-SEAL',          'Seal sticker (all products)',           null,  0.15, 13200),
  ('PKG-WCARD',         'Warranty card',                         '4911', 0.60, 5456),
  ('PKG-BOX-CORELINE',  'Box: Coreline cables',                  '4819', 5.30,  100),
  ('PKG-BOX-POWERLINE', 'Sleeve: Powerline 240W / 100W',         '4819', 8.75,    0),
  ('PKG-BOX-FUSION4X',  'Box: Fusion 4X',                        '4819', 9.50,  200),
  ('PKG-BOX-CORE30',    'Box: Core 30',                          '4819', 8.50,  118),
  ('PKG-BOX-ARC45',     'Box: Arc 45',                           '4819', 15.15, 267),
  ('PKG-BOX-ULTRA65',   'Box: Ultra 65 (Black / Orange)',        '4819', 15.15, 242),
  ('PKG-BOX-PBA',       'Box: PowerBrick Air 10K',               '4819', 13.75,   0),
  ('PKG-CTN-CORELINE',  'Master carton: Coreline (60 pcs)',      '4819', 31.50,   0),
  ('PKG-CTN-ULTRA-ARC', 'Master carton: Ultra 65 & Arc 45 (20 pcs)', '4819', 21.00, 6),
  ('PKG-CTN-CORE30',    'Master carton: Core 30 (40 pcs)',       '4819', 32.50,   6),
  ('PKG-CTN-POWERLINE', 'Master carton: Powerline (40 pcs)',     '4819', 32.50,  10),
  ('PKG-CTN-FUSION4X',  'Master carton: Fusion 4X (40 pcs)',     '4819', 35.00,   5),
  ('PKG-CTN-MAGSAFE',   'Master carton: MagSafe (20 pcs)',       '4819', 20.00,   6);

-- -----------------------------------------------------------------------------
-- APEX TRADING CO.: the same codes, and CONQRETE CORP's GSTIN on its supplier
-- -----------------------------------------------------------------------------
select set_config('app.tenant_id', 'a9e70000-0000-4000-8000-000000000001', true);

update public.products p set sku = g.new_sku
  from golive_products g
 where p.tenant_id = 'a9e70000-0000-4000-8000-000000000001' and lower(p.sku) = lower(g.old_sku);

update public.suppliers set gstin = '27AANCC6149E1ZH'
 where tenant_id = 'a9e70000-0000-4000-8000-000000000001' and upper(trim(name)) = 'CONQRETE' and gstin is null;

-- -----------------------------------------------------------------------------
-- CONQRETE CORP
-- -----------------------------------------------------------------------------
select set_config('app.tenant_id', 'cc000000-0000-4000-8000-0000000000cc', true);

do $$
declare
  c_tenant  constant uuid := 'cc000000-0000-4000-8000-0000000000cc';
  c_brand   constant uuid := 'cc100000-0000-4000-8000-000000000001';
  c_sang    constant uuid := 'cc300000-0000-4000-8000-000000000001';
  c_date    constant date := '2026-11-01';
  c_note    constant text := 'GO-LIVE 01-11-2026';
  v_delhi   uuid;
  v_g       record;
  v_pid     uuid;
  v_batch   uuid;
  v_bno     text;
  v_unit    numeric;
  v_missing text;
begin
  if exists (select 1 from public.stock_batches where tenant_id = c_tenant and notes = c_note) then
    raise exception 'The go-live data is already loaded';
  end if;

  select string_agg(g.old_sku, ', ') into v_missing from golive_products g
   where not exists (select 1 from public.products p where p.tenant_id = c_tenant and p.brand_id = c_brand and lower(p.sku) = lower(g.old_sku));
  if v_missing is not null then raise exception 'Products not found in CONQRETE CORP: %', v_missing; end if;

  select id into v_delhi from public.warehouses
   where tenant_id = c_tenant and name = 'Delhi Packing' and purpose = 'production' and is_active;
  if v_delhi is null then raise exception 'Delhi Packing warehouse not found'; end if;

  -- Rejected warehouse at Sangamner, for units damaged on a transfer.
  insert into public.warehouses (name, purpose, site)
  select 'Sangamner Rejected', 'rejected', 'Sangamner'
   where not exists (select 1 from public.warehouses where tenant_id = c_tenant and purpose = 'rejected' and site = 'Sangamner');

  -- Finished products: code, name, prices, cost, opening stock.
  for v_g in select * from golive_products loop
    select id into v_pid from public.products
     where tenant_id = c_tenant and brand_id = c_brand and lower(sku) = lower(v_g.old_sku);
    v_unit := v_g.goods + v_g.import + v_g.packaging + v_g.labour;

    update public.products
       set sku = v_g.new_sku, name = v_g.name,
           retailer_price = v_g.price, retailer_price_mode = 'inclusive',
           mrp = v_g.mrp, mrp_mode = 'inclusive',
           purchase_cost = round(v_unit, 2), purchase_cost_mode = 'exclusive'
     where id = v_pid;

    v_bno := public.next_document_number('LOT', c_date);
    insert into public.stock_batches (batch_no, product_id, source_type, unit_cost, cost_status, received_on,
                                      goods_cost, landed_cost, cost_parts, notes)
    values (v_bno, v_pid, 'opening', v_unit, 'actual', c_date, v_g.goods, v_g.import,
            jsonb_build_object('goods', v_g.goods, 'import', v_g.import, 'packaging', v_g.packaging,
                               'labour', v_g.labour, 'freight', 0),
            c_note)
    returning id into v_batch;

    if v_g.sangamner > 0 then
      insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type,
                                          reference_no, reason, batch_id, movement_date)
      values (v_pid, c_sang, 'opening', v_g.sangamner, v_unit, 'opening', v_bno, 'Opening stock as on 01-Nov-2026', v_batch, c_date);
    end if;
    if v_g.delhi > 0 then
      insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type,
                                          reference_no, reason, batch_id, movement_date)
      values (v_pid, v_delhi, 'opening', v_g.delhi, v_unit, 'opening', v_bno, 'Opening stock as on 01-Nov-2026 (at Rise, Sonipat)', v_batch, c_date);
    end if;
  end loop;

  -- Packaging pieces, leftover stock at Delhi Packing at the bill rate.
  for v_g in select * from golive_packaging loop
    select id into v_pid from public.products where tenant_id = c_tenant and brand_id = c_brand and lower(sku) = lower(v_g.sku);
    if v_pid is null then
      insert into public.products (name, brand_id, sku, hsn_code, unit_code, item_type, purchase_cost, purchase_cost_mode,
                                   retailer_price, retailer_price_mode, gst_rate, default_warehouse_id)
      values (v_g.name, c_brand, v_g.sku, v_g.hsn, 'PCS', 'packaging', v_g.rate, 'exclusive', 0, 'exclusive', 5, v_delhi)
      returning id into v_pid;
    end if;
    if v_g.left_over > 0 then
      v_bno := public.next_document_number('LOT', c_date);
      insert into public.stock_batches (batch_no, product_id, source_type, unit_cost, cost_status, received_on, goods_cost, notes)
      values (v_bno, v_pid, 'opening', v_g.rate, 'actual', c_date, v_g.rate, c_note)
      returning id into v_batch;
      insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type,
                                          reference_no, reason, batch_id, movement_date)
      values (v_pid, v_delhi, 'opening', v_g.left_over, v_g.rate, 'opening', v_bno, 'Leftover packaging as on 01-Nov-2026', v_batch, c_date);
    end if;
  end loop;

  -- First distributor: APEX TRADING CO., no credit.
  if not exists (select 1 from public.retailers where tenant_id = c_tenant and gstin = '27JVCPK9163E1Z9') then
    insert into public.retailers (shop_name, mobile, gstin, billing_address, billing_city, billing_state_code, billing_pincode,
                                  credit_days, credit_limit)
    values ('APEX TRADING CO.', '9022281117', '27JVCPK9163E1Z9',
            'Shop No. 1, 151/79 Kolapkar Plaza, Vidyanagar, In front of Yes Bank, Sangamner MIDC, Ahilyanagar',
            'Sangamner', '27', '422605', 0, 0);
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Checks
-- -----------------------------------------------------------------------------
do $$
declare
  c_tenant constant uuid := 'cc000000-0000-4000-8000-0000000000cc';
  v_units numeric; v_value numeric; v_pkg numeric; v_n int;
begin
  select sum(m.qty), round(sum(m.qty * m.unit_cost), 2) into v_units, v_value
    from public.stock_movements m join public.stock_batches b on b.id = m.batch_id
    join public.products p on p.id = m.product_id
   where b.tenant_id = c_tenant and b.notes = 'GO-LIVE 01-11-2026' and p.item_type is null;
  if v_units <> 27000 then raise exception 'Opening stock is % units, not 27,000', v_units; end if;
  if v_value <> 3314850.00 then raise exception 'Opening stock value is %, not 33,14,850.00', v_value; end if;

  select round(sum(m.qty * m.unit_cost), 2) into v_pkg
    from public.stock_movements m join public.stock_batches b on b.id = m.batch_id
    join public.products p on p.id = m.product_id
   where b.tenant_id = c_tenant and b.notes = 'GO-LIVE 01-11-2026' and p.item_type = 'packaging';
  if v_pkg <> 17338.95 then raise exception 'Leftover packaging is %, not 17,338.95', v_pkg; end if;

  select count(*) into v_n from public.products p join golive_products g on g.new_sku = p.sku
   where p.tenant_id = c_tenant and p.retailer_price = g.price and p.mrp = g.mrp;
  if v_n <> 13 then raise exception 'Only % of 13 products have their new code and prices', v_n; end if;

  if not exists (select 1 from public.retailers where tenant_id = c_tenant and gstin = '27JVCPK9163E1Z9') then
    raise exception 'Apex is not a distributor of CONQRETE CORP';
  end if;
  if not exists (select 1 from public.warehouses where tenant_id = c_tenant and purpose = 'rejected' and site = 'Sangamner') then
    raise exception 'No Sangamner Rejected warehouse';
  end if;
end $$;

commit;
