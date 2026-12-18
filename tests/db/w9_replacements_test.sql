-- =============================================================================
-- Replacements (0063)
--
-- Shop "Swap Shop", invoice of 5 cables. Own product, so stock can run out:
--   1. replaced from stock: faulty in Damaged goods, new one out, no money moves
--   2. one return, both ways: one unit credited, one replaced; sent twice = once
--   3. out of stock: it waits; the waiting unit cannot be returned, replaced
--      again or edited off the invoice; given later when stock comes
--   4. waiting, then credit instead: one row on the list, stock untouched
--   5. units kept for another shop's open invoice are not given away
--   6. refused: good item, no problem written, too many, another shop, not
--      dispatched, wrong people; nothing is left behind
--   7. audit log; units in = units out + waiting + credited
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
insert into public.retailers (shop_name, mobile, billing_city, billing_state_code)
values ('Swap Shop', '9311100098', 'Sangamner', '27'), ('Waiting Shop', '9311100099', 'Sangamner', '27');
create temp table sw (k text primary key, v uuid, n numeric);
grant all on sw to authenticated;
insert into sw select 'shop', id from public.retailers where mobile = '9311100098';
insert into sw select 'other', id from public.retailers where mobile = '9311100099';
insert into public.products (name, sku, brand_id, unit_code, gst_rate, retailer_price, retailer_price_mode, purchase_cost, purchase_cost_mode, category_id, hsn_code)
select 'Swap Cable', 'SWAP-1', brand_id, unit_code, gst_rate, 100, 'inclusive', 60, 'inclusive', category_id, hsn_code from public.products where id = '30000000-0000-0000-0000-000000000002';
insert into sw select 'p', id from public.products where sku = 'SWAP-1';
insert into public.warehouses (name) values ('Swap Store');
insert into sw select 'wh', id from public.warehouses where name = 'Swap Store';
insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reason)
select (select v from sw where k = 'p'), (select v from sw where k = 'wh'), 'stock_in', 8, 'test stock';

create function pg_temp.hand() returns numeric language sql as $$ select on_hand from public.product_stock where product_id = (select v from sw where k = 'p') $$;
create function pg_temp.bad() returns numeric language sql as $$
  select coalesce(sum(h.on_hand), 0) from public.stock_on_hand h join public.warehouses w on w.id = h.warehouse_id and w.purpose = 'rejected' where h.product_id = (select v from sw where k = 'p') $$;
create function pg_temp.owes() returns numeric language sql as $$ select outstanding from public.retailer_balances where retailer_id = (select v from sw where k = 'shop') $$;
create function pg_temp.item(q numeric, c text, g text, p text default 'no sound') returns jsonb language sql as $$
  select jsonb_build_object('invoice_line_id', (select v from sw where k = 'line'), 'qty', q, 'condition', c, 'problem', p, 'give', g) $$;
grant execute on all functions in schema pg_temp to authenticated;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
declare v_o uuid; v_i uuid;
begin
  v_o := public.save_quotation(null, (select v from sw where k = 'shop'), 15, null, jsonb_build_array(jsonb_build_object('product_id', (select v from sw where k = 'p'), 'qty', 5)));
  v_i := public.confirm_order(v_o, true, true); perform public.dispatch_invoice(v_i, (select v from sw where k = 'wh'));
  insert into sw values ('inv', v_i); insert into sw select 'line', id from public.invoice_lines where invoice_id = v_i;
  assert pg_temp.hand() = 3, 'three left to sell';
end $$;
reset role;

-- ---------- 1. from stock ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$
declare j jsonb; v_owes numeric := pg_temp.owes(); v_rep uuid;
begin
  j := public.record_return((select v from sw where k = 'shop'), jsonb_build_array(pg_temp.item(1, 'defective', 'replacement')), 'via Sachin');
  assert jsonb_array_length(j -> 'credit_notes') = 0 and jsonb_array_length(j -> 'replacements') = 1, 'a replacement and no credit note';
  v_rep := (j -> 'replacements' ->> 0)::uuid;
  assert (select replacement_no like '%/REP/%' and note = 'via Sachin' from public.replacements where id = v_rep), 'numbered';
  assert (select given_qty = 1 and given_at is not null from public.replacement_lines where replacement_id = v_rep), 'given at once';
  assert pg_temp.hand() = 2 and pg_temp.bad() = 1, 'one out of stock, the faulty one in Damaged goods';
  assert pg_temp.owes() = v_owes, 'no money moves';
  assert (select returned from jsonb_to_recordset(public.returnable_items((select v from sw where k = 'shop'))) x(returned numeric)) = 0, 'the new unit can still come back later';
  assert (select condition = 'defective' and problem = 'no sound' and given_qty = 1 and waiting_qty = 0 and credit_note_id is null and line_total = 0
            from public.returned_items where replacement_id = v_rep), 'on the list of returned items';
end $$;

-- ---------- 2. both ways in one return ----------
do $$
declare j jsonb; j2 jsonb; v_ret uuid := gen_random_uuid(); v_owes numeric := pg_temp.owes(); v_lines jsonb;
begin
  v_lines := jsonb_build_array(pg_temp.item(1, 'good', 'credit', null), pg_temp.item(1, 'damaged', 'replacement', null));
  j := public.record_return((select v from sw where k = 'shop'), v_lines, null, v_ret);
  assert jsonb_array_length(j -> 'credit_notes') = 1 and jsonb_array_length(j -> 'replacements') = 1, 'one of each';
  assert pg_temp.owes() = v_owes - 100, 'only the credited one changes the money';
  assert pg_temp.hand() = 2 and pg_temp.bad() = 2, 'good one in, new one out';
  j2 := public.record_return((select v from sw where k = 'shop'), v_lines, null, v_ret);
  assert j2 = j, 'sent twice = recorded once';
  assert (select count(*) from public.returned_items where return_id = v_ret) = 2, 'two rows';
end $$;

-- ---------- 3. out of stock ----------
do $$
declare j jsonb; v_rep uuid; v_shop uuid := (select v from sw where k = 'shop');
begin
  j := public.record_return(v_shop, jsonb_build_array(pg_temp.item(3, 'defective', 'replacement')));
  v_rep := (j -> 'replacements' ->> 0)::uuid;
  insert into sw values ('rep3', v_rep);
  assert (select qty = 3 and given_qty = 2 from public.replacement_lines where replacement_id = v_rep), 'two given, one waits';
  assert pg_temp.hand() = 0 and pg_temp.bad() = 5, 'stock';
  assert (select waiting_qty from public.returned_items where replacement_id = v_rep) = 1, 'the list says so';
  assert (select returned from jsonb_to_recordset(public.returnable_items(v_shop)) x(returned numeric)) = 2, 'one credited and one waiting are not with the shop';
  begin perform public.give_replacement(v_rep); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Still out of stock%' then raise; end if; end;
  begin perform public.record_return(v_shop, jsonb_build_array(pg_temp.item(4, 'good', 'credit', null))); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like '1 of Swap Cable already came back and is waiting%' then raise; end if; end;
  begin perform public.record_return(v_shop, jsonb_build_array(pg_temp.item(4, 'damaged', 'replacement'))); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Only 3 of Swap Cable can be replaced' then raise; end if; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager edits
set role authenticated;
do $$
declare v_i uuid := (select v from sw where k = 'inv'); v_p uuid := (select v from sw where k = 'p');
begin
  begin perform public.edit_invoice(v_i, jsonb_build_array(jsonb_build_object('invoice_line_id', (select v from sw where k = 'line'), 'qty', 1)), 'x'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like '%waiting for a replacement%' then raise; end if; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reason)
select (select v from sw where k = 'p'), (select v from sw where k = 'wh'), 'stock_in', 1, 'new stock';

-- ---------- 5. units kept for another shop ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_o uuid; v_i uuid;
begin
  v_o := public.save_quotation(null, (select v from sw where k = 'other'), 15, null, jsonb_build_array(jsonb_build_object('product_id', (select v from sw where k = 'p'), 'qty', 1)));
  v_i := public.confirm_order(v_o); insert into sw values ('open', v_i);
  begin perform public.give_replacement((select v from sw where k = 'rep3')); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Still out of stock%' then raise; end if; end;
  perform public.cancel_invoice(v_i, 'test');
  assert public.give_replacement((select v from sw where k = 'rep3')) = 1, 'free again: given';
  assert pg_temp.hand() = 0, 'out of stock again';
  begin perform public.give_replacement((select v from sw where k = 'rep3')); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Nothing is waiting%' then raise; end if; end;
end $$;

-- ---------- 4. credit instead ----------
do $$
declare j jsonb; v_rep uuid; v_line uuid; v_cn uuid; v_owes numeric := pg_temp.owes(); v_bad numeric; v_rows integer;
begin
  j := public.record_return((select v from sw where k = 'shop'), jsonb_build_array(pg_temp.item(1, 'damaged', 'replacement', 'bent')));
  v_rep := (j -> 'replacements' ->> 0)::uuid; v_bad := pg_temp.bad();
  select id into v_line from public.replacement_lines where replacement_id = v_rep;
  select count(*) into v_rows from public.returned_items;
  v_cn := public.credit_replacement(v_line);
  assert pg_temp.owes() = v_owes - 100, 'the shop gets its money';
  assert pg_temp.bad() = v_bad and pg_temp.hand() = 0, 'no stock moves: the faulty one was in already';
  assert (select count(*) from public.returned_items) = v_rows, 'still one item on the list';
  assert (select credit_note_id = v_cn and round(line_total) = 100 and waiting_qty = 0 and condition = 'damaged' and problem = 'bent' from public.returned_items where replacement_id = v_rep), 'with its credit';
  begin perform public.credit_replacement(v_line); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'This item is not waiting%' then raise; end if; end;
end $$;

-- ---------- 6. refused ----------
do $$
declare v_shop uuid := (select v from sw where k = 'shop'); n int := (select count(*) from public.replacements); m bigint := (select count(*) from public.stock_movements);
        x record; v_o uuid; v_i uuid; v_l uuid;
begin
  for x in select * from (values
      (pg_temp.item(1, 'good', 'replacement'), 'A replacement is for an item that is damaged%'),
      (pg_temp.item(1, 'defective', 'replacement', ' '), 'Write what is wrong%'),
      (pg_temp.item(99, 'damaged', 'replacement'), 'Only % can be replaced'),
      (pg_temp.item(1, 'damaged', 'cash'), 'Choose a credit note or a replacement%'),
      (pg_temp.item(0, 'damaged', 'replacement'), 'Add at least one item')) t(j, msg) loop
    begin perform public.record_return(v_shop, jsonb_build_array(x.j)); raise exception 'NOT REFUSED %', x.msg;
    exception when raise_exception then if sqlerrm not like x.msg then raise; end if; end;
  end loop;
  begin perform public.record_return((select v from sw where k = 'other'), jsonb_build_array(pg_temp.item(1, 'damaged', 'replacement'))); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'An item is not on this shop%' then raise; end if; end;
  -- credit is fine, replacement is not: neither is saved
  begin perform public.record_return(v_shop, jsonb_build_array(pg_temp.item(1, 'good', 'credit'), pg_temp.item(99, 'damaged', 'replacement'))); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Only % can be replaced' then raise; end if; end;
  assert (select count(*) from public.replacements) = n and (select count(*) from public.stock_movements) = m, 'a refused one leaves nothing';
  v_o := public.save_quotation(null, v_shop, 15, null, jsonb_build_array(jsonb_build_object('product_id', '30000000-0000-0000-0000-000000000002', 'qty', 1)));
  v_i := public.confirm_order(v_o, true, true); select id into v_l from public.invoice_lines where invoice_id = v_i;
  begin perform public.record_return(v_shop, jsonb_build_array(pg_temp.item(1, 'damaged', 'replacement') || jsonb_build_object('invoice_line_id', v_l))); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'These goods have not been dispatched%' then raise; end if; end;
end $$;
reset role;
do $$
declare u text; f text;
begin
  foreach u in array array['00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000005'] loop  -- warehouse, salesman
    perform set_config('request.jwt.claim.sub', u, false);
    set local role authenticated;
    assert (select count(*) from public.replacements) = 0 and (select count(*) from public.replacement_lines) = 0, 'not shown to ' || u;
    foreach f in array array[
      format('select public.record_return(%L, %L)', (select v from sw where k = 'shop'), jsonb_build_array(pg_temp.item(1, 'damaged', 'replacement'))),
      format('select public.give_replacement(%L)', (select v from sw where k = 'rep3')),
      'select public.credit_replacement(gen_random_uuid())', 'select public.give_replacement_line(gen_random_uuid())',
      'insert into public.replacements default values', 'update public.replacement_lines set given_qty = 0'] loop
      begin execute f; raise exception 'user % could: %', u, f;
      exception when insufficient_privilege then null; end;
    end loop;
    reset role;
  end loop;
end $$;

-- ---------- 7. the books agree ----------
select set_config('request.jwt.claim.sub', '', false);
do $$
begin
  assert not exists (select 1 from public.replacements r where
      (select sum(qty) from public.replacement_lines where replacement_id = r.id) is distinct from
      (select sum(qty) from public.stock_movements where reference_type = 'replacement' and reference_id = r.id and movement_type = 'credit_note_return')), 'every faulty unit is in Damaged goods';
  assert not exists (select 1 from public.replacements r where
      (select sum(given_qty) from public.replacement_lines where replacement_id = r.id) is distinct from
      coalesce((select -sum(qty) from public.stock_movements where reference_type = 'replacement' and reference_id = r.id and movement_type = 'stock_out'), 0)), 'units given = units out of stock';
  assert not exists (select 1 from public.replacement_lines l where not exists (select 1 from public.audit_log a where a.table_name = 'replacement_lines' and a.record_id = l.id::text)), 'lines in the audit log';
  assert not exists (select 1 from public.replacements r where not exists (select 1 from public.audit_log a where a.table_name = 'replacements' and a.record_id = r.id::text and a.changed_by = r.created_by)), 'slips in the audit log, with who';
  begin delete from public.replacement_lines; raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like '%append-only%' then raise; end if; end;
end $$;
select 'w9 replacements: all passed' as result;
