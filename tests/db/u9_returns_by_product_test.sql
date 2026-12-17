-- =============================================================================
-- Returns by product, item condition, damaged goods (0061)
--
-- Shop "Returns Shop": invoices A (3 cables, oldest), B (2 cables) and C (1
-- cable, not dispatched). Then:
--   1. returnable_items: A before B, C left out
--   2. one return over two invoices: one credit note each; good stock up, the
--      damaged and the defective unit in Damaged goods, not available for sale
--   3. sent twice = recorded once
--   4. refused: more than was sold (also by naming a line twice), another
--      shop's line, no condition, defective without a problem, not dispatched;
--      a refused return leaves nothing behind
--   5. the list, stock value without the damaged units, old-style returns
--   6. who may do what; a written-off invoice is marked
-- Cable: ₹149 + 18% GST (exclusive).
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);

insert into public.retailers (shop_name, mobile, billing_city, billing_state_code)
values ('Returns Shop', '9311100091', 'Sangamner', '27'), ('Other Shop', '9311100092', 'Sangamner', '27');

create temp table rp (k text primary key, v uuid, n numeric);
grant all on rp to authenticated;
insert into rp select 'shop', id from public.retailers where mobile = '9311100091';
insert into rp select 'other', id from public.retailers where mobile = '9311100092';
insert into rp select 'wh', w.id from public.warehouses w
  join public.stock_movements sm on sm.warehouse_id = w.id and sm.product_id = '30000000-0000-0000-0000-000000000002'
 where w.purpose is null and w.is_active group by w.id order by sum(sm.qty) desc limit 1;
insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reason)
select '30000000-0000-0000-0000-000000000002', v, 'stock_in', 50, 'test stock' from rp where k = 'wh';

-- ---------- invoices (manager, so dates can be chosen) ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_r uuid := (select v from rp where k = 'shop'); v_o uuid; v_i uuid; v_today date := (now() at time zone 'Asia/Kolkata')::date;
        x record;
begin
  -- B is made first but dated later: "oldest" goes by the invoice date
  for x in select * from (values ('b', 2, 1), ('a', 3, 5), ('c', 1, 9)) t(k, q, ago) loop
    v_o := public.save_quotation(null, v_r, 15, null, jsonb_build_array(jsonb_build_object('product_id', '30000000-0000-0000-0000-000000000002', 'qty', x.q)));
    v_i := public.confirm_order(v_o, true, true, greatest(v_today - x.ago, (extract(year from v_today - interval '3 months')::int || '-04-01')::date));
    insert into rp values (x.k, v_i);
    if x.k <> 'c' then perform public.dispatch_invoice(v_i, (select v from rp where k = 'wh'), null); end if;
  end loop;
  insert into rp select 'line_' || r.k, il.id from rp r join public.invoice_lines il on il.invoice_id = r.v where r.k in ('a', 'b', 'c');
end $$;
reset role;

-- ---------- 1. what can come back, oldest first ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$
declare j jsonb := public.returnable_items((select v from rp where k = 'shop'));
begin
  assert jsonb_array_length(j) = 2, 'two dispatched invoices, got ' || jsonb_array_length(j);
  assert (j -> 0 ->> 'invoice_id')::uuid = (select v from rp where k = 'a'), 'the oldest invoice comes first';
  assert (j -> 1 ->> 'invoice_id')::uuid = (select v from rp where k = 'b'), 'then the newer one';
  assert (j -> 0 ->> 'qty')::numeric = 3 and (j -> 0 ->> 'returned')::numeric = 0, 'quantities';
end $$;

-- ---------- 2. one return over two invoices ----------
insert into rp select 'avail0', null, available from public.product_stock where product_id = '30000000-0000-0000-0000-000000000002';
insert into rp select 'hand0', null, on_hand from public.product_stock where product_id = '30000000-0000-0000-0000-000000000002';
insert into rp select 'value0', null, on_hand from public.inventory_valuation where product_id = '30000000-0000-0000-0000-000000000002';
do $$
declare v_ids uuid[]; v_ret uuid := 'aaaaaaaa-0000-4000-8000-000000000061'; v_again uuid[]; v_lines jsonb; v_dmg uuid;
begin
  v_lines := jsonb_build_array(
    jsonb_build_object('invoice_line_id', (select v from rp where k = 'line_a'), 'qty', 1, 'condition', 'good'),
    jsonb_build_object('invoice_line_id', (select v from rp where k = 'line_a'), 'qty', 2, 'condition', 'damaged', 'problem', 'wire cut'),
    jsonb_build_object('invoice_line_id', (select v from rp where k = 'line_b'), 'qty', 1, 'condition', 'defective', 'problem', 'not charging'));
  v_ids := public.record_shop_return((select v from rp where k = 'shop'), v_lines, 'Brought by Sachin', v_ret);
  assert array_length(v_ids, 1) = 2, 'one credit note per invoice';
  assert (select grand_total from public.credit_notes where id = v_ids[1] and invoice_id = (select v from rp where k = 'a')) = 527, 'A fully returned: ₹527';
  assert (select grand_total from public.credit_notes where id = v_ids[2] and invoice_id = (select v from rp where k = 'b')) = 176, 'one of B: ₹176';
  assert (select restock from public.credit_notes where id = v_ids[1]) and not (select restock from public.credit_notes where id = v_ids[2]), 'restock only where something good came back';
  assert (select reason from public.credit_notes where id = v_ids[1]) = 'Returned · Damaged: wire cut; Good condition · Brought by Sachin',
    'reason in words, got ' || (select reason from public.credit_notes where id = v_ids[1]);

  assert (select on_hand from public.product_stock where product_id = '30000000-0000-0000-0000-000000000002') = (select n + 1 from rp where k = 'hand0'), 'only the good one is back in stock';
  assert (select available from public.product_stock where product_id = '30000000-0000-0000-0000-000000000002') = (select n + 1 from rp where k = 'avail0'), 'only the good one can be sold';
  assert (select on_hand from public.inventory_valuation where product_id = '30000000-0000-0000-0000-000000000002') = (select n + 1 from rp where k = 'value0'), 'stock value counts only the good one';
  select id into v_dmg from public.warehouses where name = 'Damaged goods';
  assert (select purpose = 'rejected' and brand_id is null from public.warehouses where id = v_dmg), 'Damaged goods made, not for sale';
  assert (select on_hand from public.stock_on_hand where warehouse_id = v_dmg and product_id = '30000000-0000-0000-0000-000000000002') = 3, 'three units there';

  -- 3. sent twice
  v_again := public.record_shop_return((select v from rp where k = 'shop'), v_lines, 'Brought by Sachin', v_ret);
  assert v_again = v_ids, 'same notes back';
  assert (select count(*) from public.credit_notes where return_id = v_ret) = 2, 'recorded once';
end $$;

-- ---------- 4. refused ----------
do $$
declare v_shop uuid := (select v from rp where k = 'shop'); v_b uuid := (select v from rp where k = 'line_b'); v_notes int := (select count(*) from public.credit_notes);
begin
  begin
    perform public.record_shop_return(v_shop, jsonb_build_array(jsonb_build_object('invoice_line_id', v_b, 'qty', 2, 'condition', 'good')));
    raise exception 'returned more than was left';
  exception when raise_exception then if sqlerrm not like 'Only 1 of%can still be returned' then raise; end if; end;
  begin
    perform public.record_shop_return(v_shop, jsonb_build_array(
      jsonb_build_object('invoice_line_id', v_b, 'qty', 1, 'condition', 'good'), jsonb_build_object('invoice_line_id', v_b, 'qty', 1, 'condition', 'damaged')));
    raise exception 'same line twice returned more than was sold';
  exception when raise_exception then if sqlerrm not like 'Only 0 of%can still be returned' then raise; end if; end;
  begin
    perform public.record_shop_return((select v from rp where k = 'other'), jsonb_build_array(jsonb_build_object('invoice_line_id', v_b, 'qty', 1, 'condition', 'good')));
    raise exception 'another shop''s item returned';
  exception when raise_exception then if sqlerrm not like 'An item is not on this shop%' then raise; end if; end;
  begin
    perform public.record_shop_return(v_shop, jsonb_build_array(jsonb_build_object('invoice_line_id', v_b, 'qty', 1)));
    raise exception 'returned without a condition';
  exception when raise_exception then if sqlerrm not like 'Choose the condition%' then raise; end if; end;
  begin
    perform public.record_shop_return(v_shop, jsonb_build_array(jsonb_build_object('invoice_line_id', v_b, 'qty', 1, 'condition', 'defective', 'problem', ' ')));
    raise exception 'defective without a problem';
  exception when raise_exception then if sqlerrm not like 'Write what is wrong%' then raise; end if; end;
  begin
    -- B is fine, C is not dispatched: nothing at all is recorded
    perform public.record_shop_return(v_shop, jsonb_build_array(
      jsonb_build_object('invoice_line_id', v_b, 'qty', 1, 'condition', 'good'),
      jsonb_build_object('invoice_line_id', (select v from rp where k = 'line_c'), 'qty', 1, 'condition', 'good')));
    raise exception 'returned before dispatch';
  exception when raise_exception then if sqlerrm not like 'These goods have not been dispatched%' then raise; end if; end;
  begin
    perform public.record_shop_return(v_shop, '[]'::jsonb);
    raise exception 'empty return';
  exception when raise_exception then if sqlerrm not like 'Add at least one item' then raise; end if; end;
  assert (select count(*) from public.credit_notes) = v_notes, 'a refused return leaves nothing behind';
end $$;

-- ---------- 5. the list; returns recorded the old way ----------
do $$
declare v_cn uuid; v_hand numeric := (select on_hand from public.product_stock where product_id = '30000000-0000-0000-0000-000000000002');
begin
  assert (select count(*) from public.returned_items where return_id = 'aaaaaaaa-0000-4000-8000-000000000061') = 3, 'three lines in the list';
  assert (select sum(qty) from public.returned_items where retailer_id = (select v from rp where k = 'shop') and condition in ('damaged', 'defective')) = 3, 'three units damaged or with a problem';
  assert (select problem from public.returned_items where condition = 'defective' and retailer_id = (select v from rp where k = 'shop')) = 'not charging', 'problem kept';
  -- the previous app version still works: no condition, "put back in stock"
  v_cn := public.create_credit_note((select v from rp where k = 'b'), 'old screen', true,
            jsonb_build_array(jsonb_build_object('invoice_line_id', (select v from rp where k = 'line_b'), 'qty', 1)));
  assert (select condition = 'good' and problem is null from public.returned_items where credit_note_id = v_cn), 'an old-style return shows as good';
  assert (select on_hand from public.product_stock where product_id = '30000000-0000-0000-0000-000000000002') = v_hand + 1, 'and goes back to stock';
  assert jsonb_array_length(public.returnable_items((select v from rp where k = 'shop'))) = 0, 'nothing left to return';
end $$;
reset role;

-- ---------- 6. who may do what ----------
do $$
declare u text;
begin
  foreach u in array array['00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000005'] loop  -- warehouse, salesman
    perform set_config('request.jwt.claim.sub', u, false);
    set local role authenticated;
    begin
      perform public.record_shop_return((select v from rp where k = 'shop'), jsonb_build_array(jsonb_build_object('invoice_line_id', (select v from rp where k = 'line_b'), 'qty', 1, 'condition', 'good')));
      raise exception 'user % recorded a return', u;
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);
  set local role authenticated;
  assert (select count(*) from public.returned_items) = 0, 'warehouse staff do not see credit notes';
  begin
    perform public.damaged_goods_warehouse((select v from rp where k = 'wh'), '30000000-0000-0000-0000-000000000002');
    raise exception 'internal function open to users';
  exception when insufficient_privilege then null;
  end;
  reset role;
end $$;

-- Damaged goods cannot be dispatched; a written-off invoice is marked.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
declare v_o uuid; v_i uuid; j jsonb;
begin
  v_o := public.save_quotation(null, (select v from rp where k = 'other'), 15, null, '[{"product_id":"30000000-0000-0000-0000-000000000002","qty":1}]'::jsonb);
  v_i := public.confirm_order(v_o);
  begin
    perform public.dispatch_invoice(v_i, (select id from public.warehouses where name = 'Damaged goods'), null);
    raise exception 'dispatched a damaged unit';
  exception when raise_exception then if sqlerrm not like 'Goods cannot be dispatched from%' then raise; end if; end;
  perform public.dispatch_invoice(v_i, (select v from rp where k = 'wh'), null);
  perform public.write_off_invoice(v_i, 1, 'rounding');
  j := public.returnable_items((select v from rp where k = 'other'));
  assert jsonb_array_length(j) = 1 and (j -> 0 ->> 'written_off')::boolean, 'written-off invoice marked';
end $$;
reset role;

-- ---------- 7. a paid invoice, a closed warehouse, the audit log ----------
insert into public.warehouses (name) values ('Closing Soon');
insert into rp select 'closing', id from public.warehouses where name = 'Closing Soon';
insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reason)
select '30000000-0000-0000-0000-000000000002', v, 'stock_in', 5, 'test stock' from rp where k = 'closing';
insert into public.retailers (shop_name, mobile, billing_city, billing_state_code) values ('Paid Shop', '9311100093', 'Sangamner', '27');
insert into rp select 'paid', id from public.retailers where mobile = '9311100093';
set role authenticated;
do $$
declare v_s uuid := (select v from rp where k = 'paid'); v_o uuid; v_i uuid;
begin
  v_o := public.save_quotation(null, v_s, 15, null, '[{"product_id":"30000000-0000-0000-0000-000000000002","qty":2}]'::jsonb);
  v_i := public.confirm_order(v_o);
  perform public.dispatch_invoice(v_i, (select v from rp where k = 'closing'), null);
  perform public.record_payment(v_s, (select grand_total from public.invoices where id = v_i), 'cash');
  insert into rp select 'line_paid', id from public.invoice_lines where invoice_id = v_i;
end $$;
reset role;
update public.warehouses set is_active = false where id = (select v from rp where k = 'closing');
set role authenticated;
do $$
declare v_s uuid := (select v from rp where k = 'paid'); v_ids uuid[]; v_to uuid;
begin
  v_ids := public.record_shop_return(v_s, jsonb_build_array(jsonb_build_object('invoice_line_id', (select v from rp where k = 'line_paid'), 'qty', 1, 'condition', 'good')));
  select warehouse_id into v_to from public.stock_movements where reference_type = 'credit_note' and reference_id = v_ids[1];
  assert (select is_active and purpose is null from public.warehouses where id = v_to), 'a good item goes to an open warehouse when its own is closed';
  assert (select outstanding = 0 and unallocated = 176 from public.retailer_balances where retailer_id = v_s), 'paid bill: the credit stays with the shop';
  assert (select closing from public.account_statement('retailer', v_s, null, null)) = -176, 'and the statement agrees';
end $$;
reset role;
do $$
begin
  assert not exists (select 1 from public.credit_notes c where c.return_id is not null and not exists (
    select 1 from public.audit_log a where a.table_name = 'credit_notes' and a.record_id = c.id::text and a.action = 'INSERT' and a.changed_by = c.created_by)),
    'every credit note is in the audit log with who made it';
  assert not exists (select 1 from public.credit_note_lines l where l.item_condition is not null and not exists (
    select 1 from public.audit_log a where a.table_name = 'credit_note_lines' and a.record_id = l.id::text and a.new_data ->> 'item_condition' = l.item_condition)),
    'every returned item is in the audit log with its condition';
  assert not exists (select 1 from public.stock_movements m where m.movement_type = 'credit_note_return' and not exists (
    select 1 from public.audit_log a where a.table_name = 'stock_movements' and a.record_id = m.id::text)),
    'every stock movement of a return is in the audit log';
  -- every unit returned with a condition is in stock exactly once
  assert not exists (select 1 from public.credit_notes c where c.return_id is not null
    and (select sum(l.qty) from public.credit_note_lines l where l.credit_note_id = c.id)
        is distinct from (select sum(m.qty) from public.stock_movements m where m.reference_type = 'credit_note' and m.reference_id = c.id)),
    'units returned = units put in stock';
end $$;
select 'u9 returns by product: all passed' as result;
