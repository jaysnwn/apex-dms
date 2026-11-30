-- =============================================================================
-- Editing issued documents (0041)
--
-- Shop "Edit Shop", product "Edit Charger" (₹100 + 18% GST, exclusive, 20 in
-- the CONQRETE Warehouse) and the Type-C cable (₹149 + 18%).
--   1. who may edit; nothing-changed and bad input refused
--   2. before dispatch: more chargers + a cable at 10% off; totals, GST, order
--      in step; reservation follows; not enough stock refused
--   3. paid in full, dispatched, then edited down: stock comes back to the
--      warehouse, the paid extra becomes shop credit
--   4. edited up: stock goes out, the shop credit pays it; the warehouse can't
--      go below zero
--   5. a line with a return: not below the returned qty, price locked, can't
--      be removed
--   6. invoice date: rules, due date follows, logged
--   7. payment date, purchase bill dates, supplier payment date
--   8. the tables stay locked outside these functions
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);

insert into public.retailers (shop_name, mobile, billing_city, billing_state_code)
values ('Edit Shop', '9311100002', 'Sangamner', '27');
insert into public.products (id, name, brand_id, sku, category_id, purchase_cost, purchase_cost_mode, retailer_price, mrp, gst_rate)
select '30000000-0000-0000-0000-0000000000e1', 'Edit Charger', brand_id, 'CQ-EDIT-1', category_id, 70, 'exclusive', 100, 199, 18
  from public.products where id = '30000000-0000-0000-0000-000000000002';
insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost)
select '30000000-0000-0000-0000-0000000000e1', id, 'stock_in', 20, 70 from public.warehouses where name = 'CONQRETE Warehouse';

create temp table ed (k text primary key, v uuid);
grant all on ed to authenticated;
insert into ed select 'shop', id from public.retailers where mobile = '9311100002';
insert into ed select 'wh', id from public.warehouses where name = 'CONQRETE Warehouse';

create function pg_temp.wh_stock(p uuid) returns numeric language sql as $$
  select coalesce(sum(qty), 0) from public.stock_movements
   where product_id = p and warehouse_id = (select v from ed where k = 'wh') $$;

-- ---------- invoice: 5 chargers = ₹590 ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
declare v_o uuid; v_i uuid;
begin
  v_o := public.save_quotation(null, (select v from ed where k = 'shop'), 15, null,
           '[{"product_id":"30000000-0000-0000-0000-0000000000e1","qty":5}]'::jsonb);
  v_i := public.confirm_order(v_o);
  insert into ed values ('inv', v_i), ('ord', v_o);
  assert (select grand_total from public.invoices where id = v_i) = 590, '5 × ₹100 + 18% = ₹590';
end $$;
reset role;

-- ---------- 1. who may edit; refused input ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$
declare v_i uuid := (select v from ed where k = 'inv');
begin
  begin
    perform public.edit_invoice(v_i, '[{"product_id":"30000000-0000-0000-0000-0000000000e1","qty":1}]'::jsonb, 'x');
    raise exception 'billing edited an invoice';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.change_invoice_date(v_i, current_date - 1, 'x');
    raise exception 'billing changed an invoice date';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
declare v_i uuid := (select v from ed where k = 'inv'); v_l uuid;
begin
  select id into v_l from public.invoice_lines where invoice_id = v_i;
  begin
    perform public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 5)), 'no change');
    raise exception 'saved an edit that changes nothing';
  exception when raise_exception then if sqlerrm <> 'Nothing has changed' then raise; end if;
  end;
  begin
    perform public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 6)), ' ');
    raise exception 'edited without a reason';
  exception when raise_exception then if sqlerrm <> 'Enter the reason' then raise; end if;
  end;
  begin
    perform public.edit_invoice(v_i, '[]'::jsonb, 'empty');
    raise exception 'emptied an invoice';
  exception when raise_exception then if sqlerrm not like 'An invoice needs at least one product' then raise; end if;
  end;
  begin
    perform public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 0)), 'zero');
    raise exception 'zero quantity';
  exception when raise_exception then if sqlerrm not like 'Quantity for % must be more than zero' then raise; end if;
  end;
  begin
    perform public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 5),
                                                       jsonb_build_object('invoice_line_id', v_l, 'qty', 1)), 'twice');
    raise exception 'same line twice';
  exception when raise_exception then if sqlerrm not like '%listed twice' then raise; end if;
  end;
  begin
    perform public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 5, 'discount_pct', 120)), 'disc');
    raise exception 'discount over 100';
  exception when raise_exception then if sqlerrm not like 'Discount on % must be 0–100%' then raise; end if;
  end;
end $$;
reset role;

-- ---------- 2. before dispatch: 8 chargers + 1 cable at 10% off ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_i uuid := (select v from ed where k = 'inv'); v_l uuid; r jsonb; v_avail numeric;
begin
  select id into v_l from public.invoice_lines where invoice_id = v_i;
  v_avail := 15;   -- 20 in stock, 5 reserved by this invoice
  begin
    perform public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 5 + v_avail + 1)), 'too many');
    raise exception 'reserved more than there is';
  exception when raise_exception then if sqlerrm not like 'Not enough stock: Edit Charger%' then raise; end if;
  end;

  r := public.edit_invoice(v_i, jsonb_build_array(
         jsonb_build_object('invoice_line_id', v_l, 'qty', 8),
         jsonb_build_object('product_id', '30000000-0000-0000-0000-000000000002', 'qty', 1, 'discount_pct', 10)), 'shop wanted more');
  -- chargers 800 + 144 = 944; cable 149 − 14.90 = 134.10 + 24.14 = 158.24; 1102.24 → 1102
  assert (r ->> 'old_total')::numeric = 590 and (r ->> 'new_total')::numeric = 1102, 'totals ' || r::text;
  assert (select taxable_total = 934.10 and cgst_total + sgst_total = 168.14 and igst_total = 0 and round_off = -0.24
                 and grand_total = 1102 and subtotal = 949 and discount_total = 14.90
            from public.invoices where id = v_i), 'invoice totals recalculated';
  assert (select count(*) from public.invoice_lines where invoice_id = v_i) = 2, 'two lines';
  assert (select line_no = 2 and qty = 1 and discount_amount = 14.90 and taxable_value = 134.10 and line_total = 158.24
                 and product_name = 'Type-C Cable 1m'
            from public.invoice_lines where invoice_id = v_i and product_id = '30000000-0000-0000-0000-000000000002'), 'cable line';
  assert (select id from public.invoice_lines where invoice_id = v_i and line_no = 1) = v_l, 'charger keeps its line';
  assert not exists (select 1 from public.stock_movements where reference_type = 'dispatch' and reason like '%edited'), 'no stock moved before dispatch';
  assert (select grand_total = 1102 and taxable_total = 934.10 from public.orders where id = (select v from ed where k = 'ord')), 'order in step';
  assert (select count(*) from public.order_lines where order_id = (select v from ed where k = 'ord')) = 2, 'order lines in step';
  assert (select count(*) from public.audit_log where table_name = 'invoice_edit' and record_id = v_i::text
            and new_data ->> 'reason' = 'shop wanted more' and (old_data ->> 'grand_total')::numeric = 590) = 1, 'edit logged';
end $$;
reset role;

do $$ begin
  assert public.product_available('30000000-0000-0000-0000-0000000000e1') = 12, 'reservation follows the edit: 20 − 8';
end $$;

-- ---------- 3. paid in full, dispatched, edited down ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing pays
set role authenticated;
do $$ begin
  insert into ed values ('pay', public.record_payment((select v from ed where k = 'shop'), 1102, 'cash'));
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_i uuid := (select v from ed where k = 'inv'); v_l uuid; r jsonb; v_s0 numeric; v_c0 numeric;
begin
  perform public.dispatch_invoice(v_i, (select v from ed where k = 'wh'));
  v_s0 := pg_temp.wh_stock('30000000-0000-0000-0000-0000000000e1');
  v_c0 := pg_temp.wh_stock('30000000-0000-0000-0000-000000000002');
  assert v_s0 = 12, '20 − 8 dispatched = 12, got ' || v_s0;
  assert (select balance from public.invoice_balances where invoice_id = v_i) = 0, 'paid';

  select id into v_l from public.invoice_lines where invoice_id = v_i and line_no = 1;
  r := public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 6)), '2 chargers and the cable not taken');
  assert (r ->> 'new_total')::numeric = 708, '6 × 118 = 708, got ' || r::text;
  assert pg_temp.wh_stock('30000000-0000-0000-0000-0000000000e1') = 14, 'two chargers back in the warehouse';
  assert pg_temp.wh_stock('30000000-0000-0000-0000-000000000002') = v_c0 + 1, 'the cable back in the warehouse';
  assert (select count(*) from public.stock_movements where movement_type = 'dispatch_reversal' and reason like '%edited'
            and reference_id = (select id from public.dispatches where invoice_id = v_i)) = 2, 'two reversals on the dispatch';
  assert (select balance from public.invoice_balances where invoice_id = v_i) = 0, 'invoice stays at zero, not below';
  assert public.shop_credit((select v from ed where k = 'shop')) = 394, 'paid extra ₹394 is shop credit';
  assert (r ->> 'credit')::numeric = 394 and (r ->> 'credit_before')::numeric = 0, 'result reports the credit';
  assert (select count(*) from public.invoice_lines where invoice_id = v_i) = 1, 'cable line removed';
end $$;
reset role;

-- ---------- 4. edited up after dispatch ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
declare v_i uuid := (select v from ed where k = 'inv'); v_l uuid; r jsonb;
begin
  select id into v_l from public.invoice_lines where invoice_id = v_i;
  begin
    perform public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 6 + 15)), 'more than the warehouse has');
    raise exception 'warehouse went below zero';
  exception when raise_exception then if sqlerrm not like 'Not enough stock of Edit Charger%' then raise; end if;
  end;
  r := public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 9, 'unit_price', 100)), 'three more sent');
  assert (r ->> 'new_total')::numeric = 1062, '9 × 118 = 1062';
  assert pg_temp.wh_stock('30000000-0000-0000-0000-0000000000e1') = 11, 'three more out';
  assert public.shop_credit((select v from ed where k = 'shop')) = 40, 'credit ₹394 pays ₹354, ₹40 left';
  assert (select balance from public.invoice_balances where invoice_id = v_i) = 0, 'paid again';
  -- price change on a line with no return
  r := public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 9, 'unit_price', 90)), 'agreed price');
  assert (r ->> 'new_total')::numeric = 956, '9 × 90 = 810 + 145.80 = 955.80 → 956, got ' || r::text;
  assert public.shop_credit((select v from ed where k = 'shop')) = 146, 'price cut goes to credit: 40 + 106';
  assert pg_temp.wh_stock('30000000-0000-0000-0000-0000000000e1') = 11, 'price change moves no stock';
end $$;
reset role;

-- ---------- 5. a line with a return ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing records the return
set role authenticated;
do $$
declare v_i uuid := (select v from ed where k = 'inv'); v_l uuid;
begin
  select id into v_l from public.invoice_lines where invoice_id = v_i;
  perform public.create_credit_note(v_i, '2 came back', true, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 2)));
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_i uuid := (select v from ed where k = 'inv'); v_l uuid; r jsonb;
begin
  select id into v_l from public.invoice_lines where invoice_id = v_i;
  begin
    perform public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 1)), 'below the return');
    raise exception 'went below the returned quantity';
  exception when raise_exception then if sqlerrm not like '2 of Edit Charger already came back%' then raise; end if;
  end;
  begin
    perform public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 9, 'unit_price', 80)), 'price');
    raise exception 'changed the price of a returned line';
  exception when raise_exception then if sqlerrm not like 'Edit Charger has a return, so its price%' then raise; end if;
  end;
  begin
    perform public.edit_invoice(v_i, '[{"product_id":"30000000-0000-0000-0000-000000000002","qty":1}]'::jsonb, 'swap');
    raise exception 'removed a returned line';
  exception when raise_exception then if sqlerrm not like 'Edit Charger has a return and cannot be removed%' then raise; end if;
  end;
  -- quantity may still change, down to what came back
  r := public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l, 'qty', 8)), 'one less');
  assert (r ->> 'new_total')::numeric = 850, '8 × 90 = 720 + 129.60 = 849.60 → 850';
  assert (select balance from public.invoice_balances where invoice_id = v_i) = 0, 'never below zero';
end $$;
reset role;

-- ---------- 6. invoice date ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_i uuid := (select v from ed where k = 'inv'); v_d date; v_o uuid; v_i2 uuid; v_new date;
begin
  begin
    perform public.change_invoice_date(v_i, current_date + 1, 'tomorrow');
    raise exception 'future invoice date';
  exception when raise_exception then if sqlerrm <> 'The invoice date cannot be in the future' then raise; end if;
  end;
  begin
    perform public.change_invoice_date(v_i, (select invoice_date from public.invoices where id = v_i), 'same');
    raise exception 'same date accepted';
  exception when raise_exception then if sqlerrm <> 'That is already the invoice date' then raise; end if;
  end;
  begin
    perform public.change_invoice_date(v_i, current_date - 400, 'last year');
    raise exception 'moved to another financial year';
  exception when raise_exception then if sqlerrm not like 'The date must stay in financial year%' then raise; end if;
  end;

  -- a fresh invoice (no return on it) moved one day back, when that day is in the same year
  v_o := public.save_quotation(null, (select v from ed where k = 'shop'), 15, null,
           '[{"product_id":"30000000-0000-0000-0000-0000000000e1","qty":1}]'::jsonb);
  v_i2 := public.confirm_order(v_o);
  if public.fy_label(current_date - 1) = public.fy_label(current_date) then
    v_new := public.change_invoice_date(v_i2, current_date - 1, 'billed late, goods went yesterday');
    assert v_new = current_date - 1 + 15, 'returns the new due date';
    assert (select invoice_date = current_date - 1 and due_date = current_date + 14 from public.invoices where id = v_i2), 'date and due date moved';
    assert (select count(*) from public.audit_log where table_name = 'invoice_date' and record_id = v_i2::text
              and (old_data ->> 'invoice_date')::date = current_date and new_data ->> 'reason' = 'billed late, goods went yesterday') = 1, 'logged';
  end if;
  -- the returned invoice's date cannot move past its return
  v_d := (select min(note_date) from public.credit_notes where invoice_id = v_i);
  assert v_d = current_date, 'return made today';
  insert into ed values ('inv2', v_i2);
end $$;
reset role;

-- ---------- 7. payment, purchase bill and supplier payment dates ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing may not
set role authenticated;
do $$ begin
  begin
    perform public.change_payment_date((select v from ed where k = 'pay'), current_date - 1, 'x');
    raise exception 'billing changed a payment date';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_p uuid := (select v from ed where k = 'pay'); v_po uuid; v_sp uuid; v_sup uuid; v_due date; v_alloc numeric;
begin
  begin
    perform public.change_payment_date(v_p, current_date + 1, 'tomorrow');
    raise exception 'future payment date';
  exception when raise_exception then if sqlerrm <> 'The payment date cannot be in the future' then raise; end if;
  end;
  begin
    perform public.change_payment_date(v_p, current_date - 400, 'last year');
    raise exception 'payment moved to another year';
  exception when raise_exception then if sqlerrm not like 'The date must stay in financial year%' then raise; end if;
  end;
  v_alloc := (select sum(amount) from public.payment_allocations where payment_id = v_p);
  if public.fy_label(current_date - 2) = public.fy_label(current_date) then
    perform public.change_payment_date(v_p, current_date - 2, 'cash came two days ago');
    assert (select payment_date from public.payments where id = v_p) = current_date - 2, 'payment date moved';
    assert (select sum(amount) from public.payment_allocations where payment_id = v_p) = v_alloc, 'still applied the same';
    assert exists (select 1 from public.audit_log where table_name = 'payment_date' and record_id = v_p::text), 'logged';
  end if;

  -- purchase: an open order has no bill dates; a received bill's dates move
  select id into v_sup from public.suppliers where name = 'CONQRETE';
  v_po := public.save_purchase(null, v_sup, (select v from ed where k = 'wh'), null, null, 30, 0, null,
            '[{"product_id":"30000000-0000-0000-0000-0000000000e1","qty":4,"unit_cost":70}]'::jsonb);
  begin
    perform public.change_purchase_dates(v_po, current_date, null, 'not received');
    raise exception 'changed dates on an open order';
  exception when raise_exception then if sqlerrm not like 'Only a received bill%' then raise; end if;
  end;
  perform public.receive_purchase(v_po, 'EDIT-BILL-1', current_date);
  begin
    perform public.change_purchase_dates(v_po, current_date + 1, null, 'tomorrow');
    raise exception 'future bill date';
  exception when raise_exception then if sqlerrm <> 'Dates cannot be in the future' then raise; end if;
  end;
  v_due := public.change_purchase_dates(v_po, current_date - 5, current_date - 3, 'bill was dated earlier');
  assert v_due = current_date + 25, 'due = bill date + 30';
  assert (select supplier_bill_date = current_date - 5 and received_date = current_date - 3 and due_date = current_date + 25
            from public.purchases where id = v_po), 'bill dates moved';
  perform public.change_purchase_dates(v_po, current_date - 4, null, 'bill date only');
  assert (select received_date from public.purchases where id = v_po) = current_date - 3, 'received date kept when not given';

  v_sp := public.record_supplier_payment(v_sup, 100, 'cash');
  begin
    perform public.change_supplier_payment_date(v_sp, current_date + 1, 'tomorrow');
    raise exception 'future supplier payment';
  exception when raise_exception then if sqlerrm <> 'The payment date cannot be in the future' then raise; end if;
  end;
  if public.fy_label(current_date - 1) = public.fy_label(current_date) then
    perform public.change_supplier_payment_date(v_sp, current_date - 1, 'paid yesterday');
    assert (select payment_date from public.supplier_payments where id = v_sp) = current_date - 1, 'supplier payment date moved';
  end if;
  assert exists (select 1 from public.audit_log where table_name = 'purchase_dates' and record_id = v_po::text), 'purchase logged';
end $$;
reset role;

-- ---------- 8. the tables stay locked outside the functions ----------
do $$
declare v_i uuid := (select v from ed where k = 'inv');
begin
  begin
    update public.invoice_lines set qty = 1 where invoice_id = v_i;
    raise exception 'invoice line edited directly';
  exception when raise_exception then if sqlerrm not like '%append-only%' then raise; end if;
  end;
  begin
    delete from public.invoice_lines where invoice_id = v_i;
    raise exception 'invoice line deleted directly';
  exception when raise_exception then if sqlerrm not like '%append-only%' then raise; end if;
  end;
  begin
    update public.invoices set invoice_date = invoice_date - 1, due_date = due_date - 1 where id = v_i;
    raise exception 'invoice date edited directly';
  exception when raise_exception then if sqlerrm not like '%cannot be edited%' then raise; end if;
  end;
  begin
    update public.invoices set grand_total = 1 where id = v_i;
    raise exception 'invoice total edited directly';
  exception when raise_exception then if sqlerrm not like '%cannot be edited%' then raise; end if;
  end;
end $$;

select 'u3 document edits: all passed' as result;
