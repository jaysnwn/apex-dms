-- =============================================================================
-- An invoice's GST number follows the shop's profile (0044)
--
-- Shop "GST Later Shop" is billed twice while unregistered; one invoice is
-- cancelled.
--   1. billing adds the GST number → the issued invoice gets it, the cancelled
--      one doesn't; nothing else on the invoice changes; it is logged
--   2. the GST number is corrected → the invoice follows
--   3. the GST number is removed → the invoice keeps the last one
--   4. the invoice copy stays locked outside the sync, and the sync can't
--      change anything but the GST number
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);

insert into public.retailers (shop_name, mobile, billing_address, billing_city, billing_pincode, billing_state_code)
values ('GST Later Shop', '9311100044', 'Main Road', 'Sangamner', '422605', '27');
insert into public.products (id, name, brand_id, sku, category_id, purchase_cost, purchase_cost_mode, retailer_price, mrp, gst_rate)
select '30000000-0000-0000-0000-0000000000f1', 'GST Charger', brand_id, 'CQ-GST-1', category_id, 70, 'exclusive', 100, 199, 18
  from public.products where id = '30000000-0000-0000-0000-000000000002';
insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost)
select '30000000-0000-0000-0000-0000000000f1', id, 'stock_in', 20, 70 from public.warehouses where name = 'CONQRETE Warehouse';

create temp table gx (k text primary key, v uuid);
grant all on gx to authenticated;
insert into gx select 'shop', id from public.retailers where mobile = '9311100044';

-- ---------- two invoices while unregistered; cancel the second ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
declare v_i uuid; v_c uuid;
begin
  v_i := public.confirm_order(public.save_quotation(null, (select v from gx where k = 'shop'), 15, null,
           '[{"product_id":"30000000-0000-0000-0000-0000000000f1","qty":2}]'::jsonb));
  v_c := public.confirm_order(public.save_quotation(null, (select v from gx where k = 'shop'), 15, null,
           '[{"product_id":"30000000-0000-0000-0000-0000000000f1","qty":1}]'::jsonb));
  perform public.cancel_invoice(v_c, 'wrong shop');
  insert into gx values ('inv', v_i), ('cxl', v_c);
  assert (select retailer_snapshot ->> 'gstin' from public.invoices where id = v_i) is null, 'issued while unregistered';
end $$;
reset role;

create temp table gx_before as select * from public.invoices where id = (select v from gx where k = 'inv');

-- ---------- 1. billing adds the GST number ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
update public.retailers set gstin = '27ABCDE1234F1Z5' where id = (select v from gx where k = 'shop');
do $$
declare v_i uuid := (select v from gx where k = 'inv'); b record; a record;
begin
  select * into a from public.invoices where id = v_i;
  assert a.retailer_snapshot ->> 'gstin' = '27ABCDE1234F1Z5', 'older invoice got the new GST number';
  assert (select retailer_snapshot ->> 'gstin' from public.invoices where id = (select v from gx where k = 'cxl')) is null,
    'a cancelled invoice is left alone';
end $$;
reset role;

do $$
declare b jsonb := (select to_jsonb(x) from gx_before x);
        a jsonb := (select to_jsonb(i) from public.invoices i where id = (select v from gx where k = 'inv'));
begin
  assert (a - 'retailer_snapshot' - 'search_text') = (b - 'retailer_snapshot' - 'search_text'), 'nothing else on the invoice changed';
  assert ((a -> 'retailer_snapshot') - 'gstin') = ((b -> 'retailer_snapshot') - 'gstin'), 'only the GST number in the shop copy changed';
  assert exists (select 1 from public.audit_log
                  where table_name = 'invoices' and record_id = (select v from gx where k = 'inv')::text and action = 'UPDATE'
                    and new_data -> 'retailer_snapshot' ->> 'gstin' = '27ABCDE1234F1Z5'), 'the change is in the audit log';
end $$;

-- ---------- 2. corrected GST number → the invoice follows ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
update public.retailers set gstin = '27ABCDE1234F2Z5' where id = (select v from gx where k = 'shop');
do $$
begin
  assert (select retailer_snapshot ->> 'gstin' from public.invoices where id = (select v from gx where k = 'inv')) = '27ABCDE1234F2Z5',
    'a corrected GST number follows';
end $$;

-- ---------- 3. GST number removed → the invoice keeps it ----------
update public.retailers set gstin = null where id = (select v from gx where k = 'shop');
do $$
begin
  assert (select retailer_snapshot ->> 'gstin' from public.invoices where id = (select v from gx where k = 'inv')) = '27ABCDE1234F2Z5',
    'removing the GST number leaves issued invoices as they were';
end $$;
reset role;

-- ---------- 4. still locked outside the sync ----------
do $$
declare v_i uuid := (select v from gx where k = 'inv');
begin
  begin
    update public.invoices set retailer_snapshot = jsonb_set(retailer_snapshot, '{gstin}', '"27ABCDE1234F3Z5"') where id = v_i;
    raise exception 'changed the GST number directly';
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'Issued invoices cannot be edited%' then raise; end if;
  end;
  perform set_config('apex.invoice_gstin_sync', 'on', true);
  begin
    update public.invoices set retailer_snapshot = jsonb_set(retailer_snapshot, '{shop_name}', '"Someone Else"') where id = v_i;
    raise exception 'the sync changed the shop name';
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'Only the GST number%' then raise; end if;
  end;
  begin
    update public.invoices set grand_total = grand_total + 1 where id = v_i;
    raise exception 'the sync changed an amount';
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'Issued invoices cannot be edited%' then raise; end if;
  end;
  perform set_config('apex.invoice_gstin_sync', 'off', true);
end $$;

\echo 'u4 invoice GST number follows the shop: all passed'
