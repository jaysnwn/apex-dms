-- =============================================================================
-- Free (₹0) items can come back (0062)
--
-- Shop "Free Shop", one invoice: 2 cables billed at 100% off (free) and 1 billed
-- normally; a second invoice with 1 free cable only. Then:
--   1. a free item returned alone: a ₹0 credit note, the goods back in stock,
--      what the shop owes unchanged
--   2. a damaged free item goes to Damaged goods
--   3. the paid one still gives its full credit, and the invoice ends at zero
--   4. an invoice with nothing but free items can come back whole
--   5. still refused: more than was given, no quantity, sent twice = once
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
insert into public.retailers (shop_name, mobile, billing_city, billing_state_code) values ('Free Shop', '9311100097', 'Sangamner', '27');
create temp table fr (k text primary key, v uuid, n numeric);
grant all on fr to authenticated;
insert into fr select 'shop', id from public.retailers where mobile = '9311100097';
insert into fr select 'wh', w.id from public.warehouses w where w.purpose is null and w.is_active
  and (w.brand_id is null or w.brand_id = (select brand_id from public.products where id = '30000000-0000-0000-0000-000000000002')) order by w.created_at, w.id limit 1;
insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reason)
select '30000000-0000-0000-0000-000000000002', v, 'stock_in', 50, 'test stock' from fr where k = 'wh';

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_o uuid; v_i uuid; p text := '30000000-0000-0000-0000-000000000002';
begin
  v_o := public.save_quotation(null, (select v from fr where k = 'shop'), 15, null, jsonb_build_array(
    jsonb_build_object('product_id', p, 'qty', 2, 'discount_pct', 100), jsonb_build_object('product_id', p, 'qty', 1)));
  v_i := public.confirm_order(v_o, true, true); perform public.dispatch_invoice(v_i, (select v from fr where k = 'wh'));
  insert into fr values ('inv', v_i);
  insert into fr select case when line_total = 0 then 'free' else 'paid' end, id, line_total from public.invoice_lines where invoice_id = v_i;
  assert (select count(*) from fr where k in ('free', 'paid')) = 2, 'one free and one paid line';
end $$;

do $$
declare v_ids uuid[]; v_shop uuid := (select v from fr where k = 'shop'); v_free uuid := (select v from fr where k = 'free');
        v_hand numeric; v_owes numeric; v_dmg numeric; v_ret uuid := gen_random_uuid(); v_n integer;
begin
  select on_hand into v_hand from public.product_stock where product_id = '30000000-0000-0000-0000-000000000002';
  select outstanding into v_owes from public.retailer_balances where retailer_id = v_shop;

  -- 1. free, good
  v_ids := public.record_shop_return(v_shop, jsonb_build_array(jsonb_build_object('invoice_line_id', v_free, 'qty', 1, 'condition', 'good')), null, v_ret);
  assert array_length(v_ids, 1) = 1 and (select grand_total = 0 and taxable_total = 0 and round_off = 0 and status = 'issued' and restock from public.credit_notes where id = v_ids[1]), 'a ₹0 credit note';
  assert (select on_hand from public.product_stock where product_id = '30000000-0000-0000-0000-000000000002') = v_hand + 1, 'back in stock';
  assert (select outstanding from public.retailer_balances where retailer_id = v_shop) = v_owes, 'the shop owes the same';
  assert (select condition = 'good' and line_total = 0 from public.returned_items where credit_note_id = v_ids[1]), 'on the list of returned items';
  assert public.record_shop_return(v_shop, jsonb_build_array(jsonb_build_object('invoice_line_id', v_free, 'qty', 1, 'condition', 'good')), null, v_ret) = v_ids, 'sent twice = once';

  -- 2. free, damaged
  select coalesce(sum(h.on_hand), 0) into v_dmg from public.stock_on_hand h join public.warehouses w on w.id = h.warehouse_id and w.purpose = 'rejected' where h.product_id = '30000000-0000-0000-0000-000000000002';
  perform public.record_shop_return(v_shop, jsonb_build_array(jsonb_build_object('invoice_line_id', v_free, 'qty', 1, 'condition', 'damaged')));
  assert (select sum(h.on_hand) from public.stock_on_hand h join public.warehouses w on w.id = h.warehouse_id and w.purpose = 'rejected' where h.product_id = '30000000-0000-0000-0000-000000000002') = v_dmg + 1, 'in Damaged goods';

  -- 5. nothing beyond what was given, nothing empty
  select count(*) into v_n from public.credit_notes;
  begin perform public.record_shop_return(v_shop, jsonb_build_array(jsonb_build_object('invoice_line_id', v_free, 'qty', 1, 'condition', 'good'))); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Only 0 of % can still be returned' then raise; end if; end;
  begin perform public.create_credit_note((select v from fr where k = 'inv'), 'x', true, jsonb_build_array(jsonb_build_object('invoice_line_id', v_free, 'qty', 0))); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm <> 'Choose at least one line' then raise; end if; end;
  assert (select count(*) from public.credit_notes) = v_n, 'a refused return leaves nothing';

  -- 3. the paid one: full credit
  v_ids := public.record_shop_return(v_shop, jsonb_build_array(jsonb_build_object('invoice_line_id', (select v from fr where k = 'paid'), 'qty', 1, 'condition', 'good')));
  assert (select c.grand_total = i.grand_total and c.grand_total > 0 from public.credit_notes c join public.invoices i on i.id = c.invoice_id where c.id = v_ids[1]), 'all the money of the invoice';
  assert (select balance from public.invoice_balances where invoice_id = (select v from fr where k = 'inv')) = 0, 'nothing left to pay';
end $$;

-- 4. an invoice of free items only
do $$
declare v_o uuid; v_i uuid; v_ids uuid[];
begin
  v_o := public.save_quotation(null, (select v from fr where k = 'shop'), 15, null, jsonb_build_array(
    jsonb_build_object('product_id', '30000000-0000-0000-0000-000000000002', 'qty', 1, 'discount_pct', 100)));
  v_i := public.confirm_order(v_o, true, true); perform public.dispatch_invoice(v_i, (select v from fr where k = 'wh'));
  v_ids := public.record_shop_return((select v from fr where k = 'shop'), (select jsonb_agg(jsonb_build_object('invoice_line_id', id, 'qty', 1, 'condition', 'good')) from public.invoice_lines where invoice_id = v_i));
  assert (select grand_total from public.credit_notes where id = v_ids[1]) = 0, 'a ₹0 invoice comes back whole';
end $$;
reset role;
select 'free returns (0062): ok' as result;
