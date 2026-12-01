-- =============================================================================
-- Delete an invoice permanently (0043)
--
-- Shop "Delete Shop", product "Delete Charger" (₹100 + 18%, 30 in the CONQRETE
-- Warehouse).
--   1. only a Super Admin; the typed number must match; reason required
--   2. not dispatched, unpaid: invoice and order gone, reservation freed,
--      no stock moved, logged with a snapshot
--   3. dispatched, edited up after dispatch, paid in full, part returned
--      (restocked) and part returned damaged (not restocked), another unpaid
--      bill for the shop: stock back = shipped − returned; returns gone;
--      the payment moves to the other bill, the rest is shop credit
--   4. the number is not reused
--   5. the tables stay locked outside delete_invoice
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);

insert into public.retailers (shop_name, mobile, billing_city, billing_state_code)
values ('Delete Shop', '9311100005', 'Sangamner', '27');
insert into public.products (id, name, brand_id, sku, category_id, purchase_cost, purchase_cost_mode, retailer_price, mrp, gst_rate)
select '30000000-0000-0000-0000-0000000000e5', 'Delete Charger', brand_id, 'CQ-DEL-1', category_id, 70, 'exclusive', 100, 199, 18
  from public.products where id = '30000000-0000-0000-0000-000000000002';
insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost)
select '30000000-0000-0000-0000-0000000000e5', id, 'stock_in', 30, 70 from public.warehouses where name = 'CONQRETE Warehouse';

create temp table dl (k text primary key, v uuid, t text);
grant all on dl to authenticated;
insert into dl select 'shop', id, null from public.retailers where mobile = '9311100005';
insert into dl select 'wh', id, null from public.warehouses where name = 'CONQRETE Warehouse';

create function pg_temp.bill(p_qty numeric) returns uuid language sql as $$
  select public.confirm_order(public.save_quotation(null, (select v from dl where k = 'shop'), 15, null,
           jsonb_build_array(jsonb_build_object('product_id', '30000000-0000-0000-0000-0000000000e5', 'qty', p_qty)))) $$;
create function pg_temp.wh_stock() returns numeric language sql as $$
  select coalesce(sum(qty), 0) from public.stock_movements
   where product_id = '30000000-0000-0000-0000-0000000000e5' and warehouse_id = (select v from dl where k = 'wh') $$;

-- ---------- 1. who, confirmation, reason ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
declare v_i uuid;
begin
  v_i := pg_temp.bill(2);
  insert into dl values ('undispatched', v_i, (select invoice_no from public.invoices where id = v_i)),
                        ('undispatched_order', (select order_id from public.invoices where id = v_i), null);
  begin
    perform public.delete_invoice(v_i, (select invoice_no from public.invoices where id = v_i), 'manager tries');
    raise exception 'a manager deleted an invoice';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
declare v_i uuid := (select v from dl where k = 'undispatched');
begin
  begin
    perform public.delete_invoice(v_i, 'CQ/WRONG', 'typo');
    raise exception 'deleted with the wrong number typed';
  exception when raise_exception then if sqlerrm not like 'Type the invoice number % to confirm' then raise; end if;
  end;
  begin
    perform public.delete_invoice(v_i, (select t from dl where k = 'undispatched'), ' ');
    raise exception 'deleted without a reason';
  exception when raise_exception then if sqlerrm <> 'Enter the reason' then raise; end if;
  end;
end $$;
reset role;

do $$ begin
  assert public.product_available('30000000-0000-0000-0000-0000000000e5') = 28, '2 reserved by the undispatched bill';
end $$;

-- ---------- 2. not dispatched, unpaid ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare v_i uuid := (select v from dl where k = 'undispatched'); r jsonb;
begin
  r := public.delete_invoice(v_i, lower((select t from dl where k = 'undispatched')), 'billed twice by mistake');
  assert (r ->> 'grand_total')::numeric = 236 and jsonb_array_length(r -> 'stock') = 0 and (r ->> 'released')::numeric = 0, r::text;
end $$;
reset role;

do $$
declare v_i uuid := (select v from dl where k = 'undispatched');
begin
  assert not exists (select 1 from public.invoices where id = v_i), 'invoice gone';
  assert not exists (select 1 from public.invoice_lines where invoice_id = v_i), 'lines gone';
  assert not exists (select 1 from public.orders where id = (select v from dl where k = 'undispatched_order')), 'order gone';
  assert not exists (select 1 from public.order_lines where order_id = (select v from dl where k = 'undispatched_order')), 'order lines gone';
  assert public.product_available('30000000-0000-0000-0000-0000000000e5') = 30, 'reservation freed';
  assert pg_temp.wh_stock() = 30, 'no stock moved for an undispatched bill';
  assert (select count(*) from public.audit_log where table_name = 'invoice_delete' and record_id = v_i::text
            and old_data ->> 'invoice_no' = (select t from dl where k = 'undispatched')
            and old_data ->> 'shop_name' = 'Delete Shop' and (old_data ->> 'grand_total')::numeric = 236
            and jsonb_array_length(old_data -> 'lines') = 1
            and new_data ->> 'reason' = 'billed twice by mistake'
            and changed_by = '00000000-0000-0000-0000-000000000001') = 1, 'logged with a snapshot';
end $$;

-- ---------- 3. dispatched, edited, paid, returned ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager bills and dispatches
set role authenticated;
do $$
declare v_i uuid; v_l uuid; v_other uuid;
begin
  v_i := pg_temp.bill(5);                                            -- 5 × 118 = 590
  perform public.dispatch_invoice(v_i, (select v from dl where k = 'wh'));
  select id into v_l from public.invoice_lines where invoice_id = v_i;
  perform public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 6)), 'one more sent'); -- 708
  perform public.record_payment((select v from dl where k = 'shop'), 708, 'cash');
  perform public.create_credit_note(v_i, '1 came back fine', true, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 1)));
  perform public.create_credit_note(v_i, '1 came back broken', false, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 1)));
  v_other := pg_temp.bill(3);                                        -- 354, unpaid
  insert into dl values ('shipped', v_i, (select invoice_no from public.invoices where id = v_i)), ('other', v_other, null);
end $$;
reset role;

do $$
begin
  -- 30 − 6 shipped + 1 restocked = 25 in the warehouse; the damaged one stays out
  assert pg_temp.wh_stock() = 25, 'before delete, got ' || pg_temp.wh_stock();
  assert public.shop_credit((select v from dl where k = 'shop')) = 0, 'returns released ₹236 to the new bill';
  assert (select balance from public.invoice_balances where invoice_id = (select v from dl where k = 'other')) = 118, 'other bill ₹354 − ₹236';
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare v_i uuid := (select v from dl where k = 'shipped'); r jsonb;
begin
  r := public.delete_invoice(v_i, (select t from dl where k = 'shipped'), 'wrong shop');
  -- shipped 6, came back 2 (1 restocked, 1 damaged): 4 go back
  assert (r -> 'stock' -> 0 ->> 'qty')::numeric = 4, 'stock back ' || r::text;
  assert (r ->> 'released')::numeric = 472, 'paid on it after the returns: 708 − 236, got ' || r::text;
end $$;
reset role;

do $$
declare v_i uuid := (select v from dl where k = 'shipped');
begin
  assert pg_temp.wh_stock() = 29, '25 + 4 back = 29 (the broken one stays out), got ' || pg_temp.wh_stock();
  assert (select count(*) from public.stock_movements where reference_type = 'invoice_delete' and reference_id = v_i
            and movement_type = 'dispatch_reversal' and qty = 4 and reference_no = (select t from dl where k = 'shipped')) = 1, 'one reversal, numbered';
  assert not exists (select 1 from public.credit_notes where invoice_id = v_i), 'returns gone';
  assert not exists (select 1 from public.dispatches where invoice_id = v_i), 'dispatch gone';
  assert not exists (select 1 from public.payment_allocations where invoice_id = v_i), 'allocations gone';
  -- all ₹708 paid is now on the other bill (₹354) and ₹354 is shop credit
  assert (select balance from public.invoice_balances where invoice_id = (select v from dl where k = 'other')) = 0, 'other bill paid';
  assert public.shop_credit((select v from dl where k = 'shop')) = 354, 'rest is shop credit, got ' || public.shop_credit((select v from dl where k = 'shop'));
  assert (select sum(amount) from public.payments where retailer_id = (select v from dl where k = 'shop')) = 708, 'the payment itself stays';
  assert (select jsonb_array_length(old_data -> 'credit_notes') from public.audit_log
           where table_name = 'invoice_delete' and record_id = v_i::text) = 2, 'deleted returns are in the record';
end $$;

-- ---------- 4. the number is not reused ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_i uuid;
begin
  v_i := pg_temp.bill(1);
  assert (select invoice_no from public.invoices where id = v_i) > (select t from dl where k = 'shipped'), 'new number after the deleted ones';
  assert (select invoice_no from public.invoices where id = v_i) <> all (array[(select t from dl where k = 'shipped'), (select t from dl where k = 'undispatched')]),
    'deleted numbers are not reused';
end $$;
reset role;

-- ---------- 5. locked outside delete_invoice ----------
do $$
declare v_i uuid := (select v from dl where k = 'other');
begin
  begin
    delete from public.invoices where id = v_i;
    raise exception 'invoice deleted directly';
  exception when raise_exception then if sqlerrm not like '%append-only%' then raise; end if;
  end;
  begin
    delete from public.invoice_lines where invoice_id = v_i;
    raise exception 'invoice lines deleted directly';
  exception when raise_exception then if sqlerrm not like '%append-only%' then raise; end if;
  end;
  assert exists (select 1 from public.credit_notes), 'earlier tests left returns to try this on';
  begin
    delete from public.credit_notes;
    raise exception 'credit notes deleted directly';
  exception when raise_exception then if sqlerrm not like '%append-only%' then raise; end if;
  end;
end $$;

select 'u5 delete invoice: all passed' as result;
