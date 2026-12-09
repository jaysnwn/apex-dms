-- =============================================================================
-- Write-offs (0047)
--
-- Shop "Write-off Shop": invoice A (3 cables, ₹527) and B (2 cables, ₹352).
-- ₹525 cash comes in: A is left with ₹2. Then:
--   1. who may write off (Super Admin only), limits, reasons
--   2. ₹2 written off: A paid; balances, Outstanding, open amount agree
--   3. B given as a gift: whole ₹352 written off
--   4. statement: "written off" figure, ledger lines, closing = 0
--   5. returns and edits wait for the write-off to be undone
--   6. undo: B owes ₹352 again; a later payment pays it
--   7. a cancelled invoice's write-off counts nowhere
--   8. GST: invoices and their totals unchanged
-- Cable: ₹149 + 18% GST (exclusive).
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);

insert into public.retailers (shop_name, mobile, billing_city, billing_state_code)
values ('Write-off Shop', '9311100061', 'Sangamner', '27');

create temp table wo (k text primary key, v uuid);
grant all on wo to authenticated;
insert into wo select 'shop', id from public.retailers where mobile = '9311100061';

-- ---------- invoices A and B; ₹525 paid (billing) ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
set role authenticated;
do $$
declare v_r uuid := (select v from wo where k = 'shop'); v_o uuid; v_a uuid; v_b uuid;
begin
  v_o := public.save_quotation(null, v_r, 15, null, '[{"product_id":"30000000-0000-0000-0000-000000000002","qty":3}]'::jsonb);
  v_a := public.confirm_order(v_o);
  v_o := public.save_quotation(null, v_r, 15, null, '[{"product_id":"30000000-0000-0000-0000-000000000002","qty":2}]'::jsonb);
  v_b := public.confirm_order(v_o);
  insert into wo values ('a', v_a), ('b', v_b);
  perform public.record_payment(v_r, 525, 'cash');
  assert (select balance from public.invoice_balances where invoice_id = v_a) = 2, 'A has ₹2 left';
  assert (select balance from public.invoice_balances where invoice_id = v_b) = 352, 'B unpaid';
end $$;
reset role;

-- ---------- 1. only a Super Admin; limits and reasons ----------

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_a uuid := (select v from wo where k = 'a');
begin
  begin
    perform public.write_off_invoice(v_a, 2, 'rounding');
    raise exception 'user 002 wrote off';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.invoice_write_offs (write_off_no, invoice_id, retailer_id, write_off_date, amount, reason)
    values ('X', v_a, (select v from wo where k = 'shop'), current_date, 2, 'rounding');
    raise exception 'user 002 inserted a write-off row';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
set role authenticated;
do $$
declare v_a uuid := (select v from wo where k = 'a');
begin
  begin
    perform public.write_off_invoice(v_a, 2, 'rounding');
    raise exception 'user 003 wrote off';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.invoice_write_offs (write_off_no, invoice_id, retailer_id, write_off_date, amount, reason)
    values ('X', v_a, (select v from wo where k = 'shop'), current_date, 2, 'rounding');
    raise exception 'user 003 inserted a write-off row';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);
set role authenticated;
do $$
declare v_a uuid := (select v from wo where k = 'a');
begin
  begin
    perform public.write_off_invoice(v_a, 2, 'rounding');
    raise exception 'user 004 wrote off';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.invoice_write_offs (write_off_no, invoice_id, retailer_id, write_off_date, amount, reason)
    values ('X', v_a, (select v from wo where k = 'shop'), current_date, 2, 'rounding');
    raise exception 'user 004 inserted a write-off row';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$
declare v_a uuid := (select v from wo where k = 'a');
begin
  begin
    perform public.write_off_invoice(v_a, 2, 'rounding');
    raise exception 'user 005 wrote off';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.invoice_write_offs (write_off_no, invoice_id, retailer_id, write_off_date, amount, reason)
    values ('X', v_a, (select v from wo where k = 'shop'), current_date, 2, 'rounding');
    raise exception 'user 005 inserted a write-off row';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare v_a uuid := (select v from wo where k = 'a');
begin
  begin
    perform public.write_off_invoice(v_a, 3, 'rounding');
    raise exception 'wrote off more than is left';
  exception when raise_exception then
    if sqlerrm <> 'Only ₹2 is left to pay on this invoice' then raise; end if;
  end;
  begin
    perform public.write_off_invoice(v_a, 0, 'rounding');
    raise exception 'wrote off zero';
  exception when raise_exception then
    if sqlerrm <> 'Amount must be more than zero' then raise; end if;
  end;
  begin
    perform public.write_off_invoice(v_a, 2, 'because');
    raise exception 'unknown reason accepted';
  exception when raise_exception then
    if sqlerrm <> 'Pick a reason' then raise; end if;
  end;
  begin
    perform public.write_off_invoice(v_a, 2, 'other', '  ');
    raise exception 'other without a note accepted';
  exception when raise_exception then
    if sqlerrm not like 'Write a note%' then raise; end if;
  end;
end $$;
reset role;

-- ---------- 2. ₹2 written off ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare v_r uuid := (select v from wo where k = 'shop'); v_a uuid := (select v from wo where k = 'a'); v_w uuid;
begin
  v_w := public.write_off_invoice(v_a, 2, 'rounding', 'shop paid 525');
  insert into wo values ('w_a', v_w);
  assert (select write_off_no like '%/WO/%/00001' and amount = 2 and status = 'active' and retailer_id = v_r
            from public.invoice_write_offs where id = v_w), 'write-off row with its number';
  assert (select balance = 0 and due_status = 'paid' from public.invoice_balances where invoice_id = v_a), 'A paid';
  assert (select outstanding from public.retailer_balances where retailer_id = v_r) = 352, 'Outstanding is only B';
  begin
    perform public.write_off_invoice(v_a, 1, 'rounding');
    raise exception 'wrote off a paid invoice';
  exception when raise_exception then
    if sqlerrm <> 'Nothing is left to pay on this invoice' then raise; end if;
  end;
end $$;
reset role;

-- ---------- 3. B given as a gift ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare v_r uuid := (select v from wo where k = 'shop'); v_b uuid := (select v from wo where k = 'b'); v_w uuid;
begin
  v_w := public.write_off_invoice(v_b, 352, 'gift', 'given to a friend');
  insert into wo values ('w_b', v_w);
  assert (select balance from public.invoice_balances where invoice_id = v_b) = 0, 'B cleared';
  assert (select outstanding from public.retailer_balances where retailer_id = v_r) = 0, 'shop owes nothing';
  assert public.shop_credit(v_r) = 0, 'no shop credit from a write-off';
end $$;
reset role;

-- ---------- 4. statement (manager reads it) ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare v_r uuid := (select v from wo where k = 'shop'); s record;
begin
  select * into s from public.account_statement('retailer', v_r, null, null);
  assert s.invoiced = 879 and s.collected = 525 and s.written_off = 354, 'invoiced 879, collected 525, written off 354';
  assert s.closing = 0 and s.bills_due = 0 and s.advance = 0, 'closing 0, got ' || s.closing;
  assert s.entries = 5, '2 invoices + 1 payment + 2 write-offs, got ' || s.entries;
  assert (select count(*) from public.account_statement_entries('retailer', v_r, null, null) where kind = 'write_off' and credit > 0) = 2,
    'two write-off lines';
  assert (select balance from public.account_statement_entries('retailer', v_r, null, null) order by line_no desc limit 1) = 0,
    'running balance ends at 0';
  assert (select sum(debit) - sum(credit) from public.retailer_ledger where retailer_id = v_r) = 0, 'shop ledger ends at 0';
  -- a period starting tomorrow: everything is in the opening balance
  select * into s from public.account_statement('retailer', v_r, current_date + 1, current_date + 1);
  assert s.opening = 0 and s.written_off = 0, 'opening counts earlier write-offs';
  -- the manager sees write-offs but cannot make them
  assert (select count(*) from public.invoice_write_offs where retailer_id = v_r) = 2, 'manager sees the write-offs';
end $$;
reset role;

-- ---------- 5. returns and edits wait for the undo ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare v_b uuid := (select v from wo where k = 'b'); v_line uuid;
begin
  select id into v_line from public.invoice_lines where invoice_id = v_b;
  begin
    perform public.create_credit_note(v_b, 'back', false, jsonb_build_array(jsonb_build_object('invoice_line_id', v_line, 'qty', 1)));
    raise exception 'returned items of a written-off invoice';
  exception when raise_exception then
    if sqlerrm not like 'Part of this invoice is written off%' then raise; end if;
  end;
  begin
    perform public.edit_invoice(v_b, jsonb_build_array(jsonb_build_object('invoice_line_id', v_line, 'qty', 1)), 'sold one less');
    raise exception 'edited a written-off invoice';
  exception when raise_exception then
    if sqlerrm not like 'Part of this invoice is written off%' then raise; end if;
  end;
end $$;
reset role;

-- ---------- 6. undo ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
begin
  perform public.undo_write_off((select v from wo where k = 'w_b'), 'not a gift');
  raise exception 'manager undid a write-off';
exception when insufficient_privilege then null;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare v_r uuid := (select v from wo where k = 'shop'); v_b uuid := (select v from wo where k = 'b');
begin
  begin
    perform public.undo_write_off((select v from wo where k = 'w_b'), ' ');
    raise exception 'undo without a reason';
  exception when raise_exception then
    if sqlerrm <> 'Enter the reason' then raise; end if;
  end;
  perform public.undo_write_off((select v from wo where k = 'w_b'), 'friend will pay after all');
  assert (select status = 'undone' and undo_reason = 'friend will pay after all' and undone_by is not null
            from public.invoice_write_offs where id = (select v from wo where k = 'w_b')), 'marked undone';
  assert (select balance from public.invoice_balances where invoice_id = v_b) = 352, 'B owes ₹352 again';
  begin
    perform public.undo_write_off((select v from wo where k = 'w_b'), 'again');
    raise exception 'undone twice';
  exception when raise_exception then
    if sqlerrm <> 'This write-off is already undone' then raise; end if;
  end;
  perform public.record_payment(v_r, 352, 'cash');
  assert (select balance from public.invoice_balances where invoice_id = v_b) = 0, 'payment pays B';
  assert public.shop_credit(v_r) = 0, 'nothing extra';
  assert (select written_off from public.account_statement('retailer', v_r, null, null)) = 2, 'only the ₹2 is still written off';
end $$;
reset role;

-- ---------- 7. a cancelled invoice's write-off counts nowhere ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare v_r uuid := (select v from wo where k = 'shop'); v_o uuid; v_c uuid;
begin
  v_o := public.save_quotation(null, v_r, 15, null, '[{"product_id":"30000000-0000-0000-0000-000000000002","qty":1}]'::jsonb);
  v_c := public.confirm_order(v_o);
  perform public.write_off_invoice(v_c, 50, 'bad_debt');
  perform public.cancel_invoice(v_c, 'billed by mistake');
  assert (select written_off from public.account_statement('retailer', v_r, null, null)) = 2, 'cancelled invoice: its write-off not counted';
  assert not exists (select 1 from public.retailer_ledger where retailer_id = v_r and kind = 'write_off' and doc_id = v_c),
    'not in the ledger';
  begin
    perform public.write_off_invoice(v_c, 1, 'rounding');
    raise exception 'wrote off a cancelled invoice';
  exception when raise_exception then
    if sqlerrm <> 'This invoice is cancelled' then raise; end if;
  end;
end $$;
reset role;

-- ---------- 8. invoices themselves unchanged (GST) ----------
do $$
begin
  assert (select grand_total from public.invoices where id = (select v from wo where k = 'a')) = 527, 'A still ₹527';
  assert (select grand_total from public.invoices where id = (select v from wo where k = 'b')) = 352, 'B still ₹352';
  assert not exists (select 1 from public.credit_notes where invoice_id in (select v from wo where k in ('a', 'b'))), 'no credit notes';
  assert not exists (select 1 from public.invoice_balances where balance < 0), 'no invoice anywhere below zero';
end $$;

do $$
begin
  assert (select count(*) from public.audit_log where table_name = 'invoice_write_offs') >= 4, 'write-offs and the undo are in the audit log';
end $$;

\echo 'u6 write-offs: all passed'
