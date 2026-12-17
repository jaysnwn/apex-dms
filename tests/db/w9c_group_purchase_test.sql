-- =============================================================================
-- w9c: purchases from our other businesses (0065)
-- A second business on the system ("GRP Corp", like CONQRETE CORP) invoices
-- Apex (the shop's GSTIN is Apex's GSTIN). Apex's office sees that invoice and
-- turns it into a purchase order; nobody else sees anything.
-- =============================================================================
\set ON_ERROR_STOP 1

-- ---------- The seller business, with a shop that is Apex ----------
insert into public.tenants (id, slug, display_name, legal_name)
values ('d0000000-0000-4000-8000-00000000000d', 'grp-corp', 'GRP CORP', 'GRP CORP PRIVATE LIMITED');
insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values
  ('d1000000-0000-4000-8000-000000000001', 'owner@grp.test', '{"role":"super_admin","tenant_id":"d0000000-0000-4000-8000-00000000000d"}', '{"full_name":"GRP Owner"}');

select set_config('app.tenant_id', 'd0000000-0000-4000-8000-00000000000d', false);
insert into public.company_settings (legal_name, gstin, state_code, doc_prefix) values ('GRP CORP PRIVATE LIMITED', '27AANCC6149E1ZH', '27', 'GRP');
insert into public.units (code, name) values ('PCS', 'Pieces');
insert into public.brands (id, name, code) values ('d2000000-0000-4000-8000-000000000001', 'GRPBRAND', 'GRP');
insert into public.profile_brands (user_id, brand_id) values ('d1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001');
insert into public.warehouses (id, name, brand_id) values ('d3000000-0000-4000-8000-000000000001', 'GRP Sangamner', 'd2000000-0000-4000-8000-000000000001');
insert into public.products (id, name, brand_id, sku, purchase_cost, retailer_price, distributor_price, mrp, gst_rate) values
  ('d5000000-0000-4000-8000-000000000001', 'GRP Charger 65W', 'd2000000-0000-4000-8000-000000000001', 'GRP-CHG-65', 300, 500, 500, 999, 18),
  ('d5000000-0000-4000-8000-000000000002', 'GRP Cable C-C', 'd2000000-0000-4000-8000-000000000001', 'GRP-CBL-CC', 40, 90, 90, 299, 18);
insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reason) values
  ('d5000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', 'opening', 100, 'opening'),
  ('d5000000-0000-4000-8000-000000000002', 'd3000000-0000-4000-8000-000000000001', 'opening', 100, 'opening');
insert into public.retailers (id, shop_name, mobile, gstin, billing_address, billing_city, billing_pincode, billing_state_code) values
  ('d9000000-0000-4000-8000-000000000001', 'APEX TRADING CO.', '9822111001', '27JVCPK9163E1Z9', 'Main Road', 'Sangamner', '422605', '27'),
  ('d9000000-0000-4000-8000-000000000002', 'Someone Else Traders', '9822111002', '27ABCDE1234F1Z5', 'Market Yard', 'Nashik', '422001', '27');

-- ---------- Apex: its GSTIN, the same SKUs, and a supplier with GRP's GSTIN ----------
select set_config('app.tenant_id', 'a9e70000-0000-4000-8000-000000000001', false);
create temp table grp_saved as select gstin from public.company_settings where tenant_id = 'a9e70000-0000-4000-8000-000000000001';
update public.company_settings set gstin = '27JVCPK9163E1Z9' where tenant_id = 'a9e70000-0000-4000-8000-000000000001';
insert into public.products (id, name, brand_id, sku, purchase_cost, retailer_price, mrp, gst_rate)
select 'd6000000-0000-4000-8000-000000000001', 'GRP Charger 65W (Apex)', id, 'grp-chg-65', 0, 600, 999, 18 from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';
insert into public.suppliers (id, name, gstin) values ('d7000000-0000-4000-8000-000000000001', 'GRP CORP', '27AANCC6149E1ZH');

-- ---------- GRP invoices Apex (two products) and another shop ----------
select set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000001', false);
set role authenticated;
do $$
declare v_o uuid; v_i uuid; v_x uuid;
begin
  assert public.current_tenant_id() = 'd0000000-0000-4000-8000-00000000000d', 'GRP owner works in GRP';
  v_o := public.save_quotation(null, 'd9000000-0000-4000-8000-000000000001', 30, null,
    '[{"product_id":"d5000000-0000-4000-8000-000000000001","qty":20},{"product_id":"d5000000-0000-4000-8000-000000000002","qty":50}]'::jsonb);
  v_i := public.confirm_order(v_o);
  v_o := public.save_quotation(null, 'd9000000-0000-4000-8000-000000000002', 30, null,
    '[{"product_id":"d5000000-0000-4000-8000-000000000001","qty":1}]'::jsonb);
  v_x := public.confirm_order(v_o);
  perform set_config('grp.inv', v_i::text, false);
  perform set_config('grp.other', v_x::text, false);
  -- GRP itself sees nothing addressed to it
  assert (select count(*) from public.group_invoices()) = 0, 'GRP has no bills from other businesses';
end $$;
reset role;

-- ---------- Nobody can call the cross-business read directly ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- Apex manager
set role authenticated;
do $$
begin
  perform * from public.group_invoice_feed('a9e70000-0000-4000-8000-000000000001', '27JVCPK9163E1Z9');
  raise exception 'the feed was callable from the API';
exception when insufficient_privilege then null;
end $$;

-- ---------- Apex sees only its own invoice, without GRP's costs ----------
do $$
declare v record; v_pur uuid; v_p public.purchases%rowtype;
begin
  assert (select count(*) from public.group_invoices()) = 1, 'Apex sees one invoice (not the other shop''s)';
  select * into v from public.group_invoices();
  assert v.invoice_id = current_setting('grp.inv')::uuid, 'it is the invoice to Apex';
  assert v.seller_name = 'GRP CORP PRIVATE LIMITED' and v.seller_gstin = '27AANCC6149E1ZH', 'seller shown: ' || coalesce(v.seller_name, '-') || ' ' || coalesce(v.seller_gstin, '-');
  assert v.supplier_id = 'd7000000-0000-4000-8000-000000000001', 'supplier found by GSTIN';
  assert v.purchase_id is null, 'not yet a purchase';
  assert jsonb_array_length(v.lines) = 2 and not (v.lines -> 0 ? 'unit_cost'), 'two lines, no cost price';
  assert (select count(*) from public.invoices) = (select count(*) from public.invoices where tenant_id = 'a9e70000-0000-4000-8000-000000000001'),
    'GRP''s invoices stay invisible as rows';

  -- The cable is not an Apex product yet
  begin
    perform public.purchase_from_group_invoice(v.invoice_id, v.supplier_id, '60000000-0000-0000-0000-000000000002');
    raise exception 'made a purchase with a missing product';
  exception when sqlstate 'P0001' then assert sqlerrm like '%GRP Cable C-C (GRP-CBL-CC)%', sqlerrm;
  end;
end $$;
reset role;
insert into public.products (id, name, brand_id, sku, purchase_cost, retailer_price, mrp, gst_rate)
select 'd6000000-0000-4000-8000-000000000002', 'GRP Cable (Apex)', id, 'GRP-CBL-CC', 0, 120, 299, 12 from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';
set role authenticated;
do $$
declare v_inv uuid := current_setting('grp.inv')::uuid; v_pur uuid; v_p public.purchases%rowtype; v_g numeric;
begin
  -- Different GST rate here
  begin
    perform public.purchase_from_group_invoice(v_inv, 'd7000000-0000-4000-8000-000000000001', '60000000-0000-0000-0000-000000000002');
    raise exception 'made a purchase with a different GST rate';
  exception when sqlstate 'P0001' then assert sqlerrm like 'GST rates differ%GRP Cable (Apex): 18% on the invoice, 12% here%', sqlerrm;
  end;
end $$;
reset role;
update public.products set gst_rate = 18 where id = 'd6000000-0000-4000-8000-000000000002';
-- A supplier with another GSTIN is refused
insert into public.suppliers (id, name, gstin) values ('d7000000-0000-4000-8000-000000000002', 'Wrong Co', '27ZZZZZ9999Z1Z9');
set role authenticated;
do $$
declare v_inv uuid := current_setting('grp.inv')::uuid; v_pur uuid; v_p public.purchases%rowtype; v_g numeric;
begin
  begin
    perform public.purchase_from_group_invoice(v_inv, 'd7000000-0000-4000-8000-000000000002', '60000000-0000-0000-0000-000000000002');
    raise exception 'wrong supplier accepted';
  exception when sqlstate 'P0001' then assert sqlerrm like '%but the invoice is from GSTIN 27AANCC6149E1ZH%', sqlerrm;
  end;

  v_pur := public.purchase_from_group_invoice(v_inv, 'd7000000-0000-4000-8000-000000000001', '60000000-0000-0000-0000-000000000002');
  select * into v_p from public.purchases where id = v_pur;
  select grand_total into v_g from public.group_invoices();
  assert v_p.status = 'ordered' and v_p.grand_total = v_g, 'purchase order for the invoice total';
  assert (select count(*) from public.purchase_lines where purchase_id = v_pur) = 2, 'two lines';
  assert (select qty from public.purchase_lines where purchase_id = v_pur and product_id = 'd6000000-0000-4000-8000-000000000001') = 20, '20 chargers';
  assert v_p.supplier_bill_no = (select invoice_no from public.group_invoices()) and v_p.supplier_bill_date = (select invoice_date from public.group_invoices()), 'GRP''s invoice is the bill';
  assert (select purchase_no from public.group_invoices()) = v_p.purchase_no, 'list shows the purchase';

  begin
    perform public.purchase_from_group_invoice(v_inv, 'd7000000-0000-4000-8000-000000000001', '60000000-0000-0000-0000-000000000002');
    raise exception 'made twice';
  exception when sqlstate 'P0001' then assert sqlerrm like '%already a purchase%', sqlerrm;
  end;

  -- Received as usual with the invoice as the bill
  perform public.receive_purchase(v_pur, v_p.supplier_bill_no, v_p.supplier_bill_date);
  assert (select sum(qty) from public.stock_movements where product_id = 'd6000000-0000-4000-8000-000000000001') = 20, 'stock in';
end $$;
reset role;

-- ---------- Others in Apex see nothing ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);  -- warehouse
set role authenticated;
do $$
begin
  perform * from public.group_invoices();
  raise exception 'warehouse saw the bills';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ---------- GRP cancels another invoice to Apex: shown as cancelled, cannot be bought ----------
select set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000001', false);
set role authenticated;
do $$
declare v_o uuid; v_i uuid;
begin
  v_o := public.save_quotation(null, 'd9000000-0000-4000-8000-000000000001', 30, null, '[{"product_id":"d5000000-0000-4000-8000-000000000001","qty":2}]'::jsonb);
  v_i := public.confirm_order(v_o);
  perform public.cancel_invoice(v_i, 'wrong quantity');
  perform set_config('grp.cancelled', v_i::text, false);
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- Apex billing
set role authenticated;
do $$
begin
  assert (select status from public.group_invoices() where invoice_id = current_setting('grp.cancelled')::uuid) = 'cancelled', 'cancelled one listed as cancelled';
  begin
    perform public.purchase_from_group_invoice(current_setting('grp.cancelled')::uuid, 'd7000000-0000-4000-8000-000000000001', '60000000-0000-0000-0000-000000000002');
    raise exception 'bought a cancelled invoice';
  exception when sqlstate 'P0001' then assert sqlerrm like '%was cancelled by GRP CORP%', sqlerrm;
  end;
  begin
    perform public.purchase_from_group_invoice(current_setting('grp.other')::uuid, 'd7000000-0000-4000-8000-000000000001', '60000000-0000-0000-0000-000000000002');
    raise exception 'bought another shop''s invoice';
  exception when sqlstate 'P0002' then null;
  end;
end $$;
reset role;

-- ---------- No GSTIN on Apex: nothing ----------
update public.company_settings set gstin = null where tenant_id = 'a9e70000-0000-4000-8000-000000000001';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$ begin
  assert (select count(*) from public.group_invoices()) = 0, 'no GSTIN, no bills';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
update public.company_settings set gstin = (select gstin from grp_saved) where tenant_id = 'a9e70000-0000-4000-8000-000000000001';
\echo 'w9c purchases from our businesses: all passed'
