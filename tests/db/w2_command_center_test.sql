-- =============================================================================
-- Sales & Collections Command Center (0052)
--   1. only a Manager / Super Admin may open it
--   2. every total equals the same total worked out straight from the tables
--   3. categories: GST + non-GST = total; GST shops are inside GST;
--      collections: GST bills + non-GST bills + not applied = total
--   4. a payment split over a GST and a non-GST bill is counted once, by part
--   5. salesmen add up to the whole; one salesman's view equals his row
--   6. the previous period is the same length just before
-- Runs after the earlier suites (their invoices and payments are the data).
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '', false);

-- ---------- 1. who may open it ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$ begin
  perform public.command_center(current_date - 30, current_date);
  raise exception 'billing opened the Command Center' using errcode = 'ZZ999';
exception when insufficient_privilege then null;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);  -- salesman
set role authenticated;
do $$ begin
  perform public.command_center(current_date - 30, current_date);
  raise exception 'a salesman opened the Command Center' using errcode = 'ZZ999';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ---------- 4. a payment split over a GST and a non-GST bill ----------
-- Two open bills of one shop, one with GST and one without; pay part of each.
create temp table w2 (k text primary key, v numeric);
grant all on w2 to authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
declare v_g record; v_n record; v_p uuid; v_before jsonb; v_after jsonb; v_o uuid;
begin
  -- one bill without GST (BLUEI) and one with GST (CONQRETE) for w1's Vikas Shop
  v_o := public.save_quotation(null, '20000000-0000-0000-0000-0000000000e1', 15, null, '[{"product_id":"31000000-0000-0000-0000-000000000001","qty":1}]');
  perform public.confirm_order(v_o, true, true);
  v_o := public.save_quotation(null, '20000000-0000-0000-0000-0000000000e1', 15, null, '[{"product_id":"30000000-0000-0000-0000-000000000002","qty":1}]');
  perform public.confirm_order(v_o, true, true);
  select i.id, i.retailer_id, b.balance open into v_g
    from public.invoices i join public.invoice_balances b on b.invoice_id = i.id
   where i.status = 'issued' and not i.is_opening and i.cgst_total + i.sgst_total + i.igst_total > 0
     and b.balance >= 2
     and exists (select 1 from public.invoices n join public.invoice_balances nb on nb.invoice_id = n.id
                  where n.retailer_id = i.retailer_id and n.status = 'issued' and not n.is_opening
                    and n.cgst_total + n.sgst_total + n.igst_total = 0 and nb.balance >= 2)
   limit 1;
  if v_g.id is null then
    raise exception 'w2: no shop with both kinds of open bill';
  end if;
  select n.id, nb.balance open into v_n
    from public.invoices n join public.invoice_balances nb on nb.invoice_id = n.id
   where n.retailer_id = v_g.retailer_id and n.status = 'issued' and not n.is_opening
     and n.cgst_total + n.sgst_total + n.igst_total = 0 and nb.balance >= 2 limit 1;
  v_before := public.command_center(current_date, current_date) -> 'collections';
  v_p := public.record_payment(v_g.retailer_id, 3, 'cash',
           p_allocations => jsonb_build_array(jsonb_build_object('invoice_id', v_g.id, 'amount', 1),
                                              jsonb_build_object('invoice_id', v_n.id, 'amount', 1)));
  v_after := public.command_center(current_date, current_date) -> 'collections';
  assert (v_after ->> 'total')::numeric = (v_before ->> 'total')::numeric + 3, 'counted once, in full';
  assert (v_after ->> 'gst')::numeric = (v_before ->> 'gst')::numeric + 1, 'GST part';
  assert (v_after ->> 'nongst')::numeric = (v_before ->> 'nongst')::numeric + 1, 'non-GST part';
  assert (v_after ->> 'not_applied')::numeric = (v_before ->> 'not_applied')::numeric + 1, 'the rest not applied';
end $$;

-- ---------- 2, 3, 5, 6 over the whole test history ----------
do $$
declare
  v_from date := current_date - 120;
  v_to   date := current_date;
  c jsonb := public.command_center(v_from, v_to);
  s jsonb := c -> 'sales';
  k jsonb := c -> 'collections';
  v numeric;
  v_one jsonb;
  v_id uuid;
begin
  -- 2. straight from the tables
  select coalesce(sum(grand_total), 0) into v from public.invoices
   where status = 'issued' and not is_opening and invoice_date between v_from and v_to;
  assert (s ->> 'total')::numeric = v, format('sales %s <> %s', s ->> 'total', v);
  assert (s ->> 'invoices')::int = (select count(*) from public.invoices where status = 'issued' and not is_opening and invoice_date between v_from and v_to), 'invoice count';
  select coalesce(sum(amount), 0) into v from public.payments where status in ('received', 'cheque_pending') and payment_date between v_from and v_to;
  assert (k ->> 'total')::numeric = v, format('collections %s <> %s', k ->> 'total', v);
  assert (k ->> 'cash')::numeric + (k ->> 'upi')::numeric + (k ->> 'other')::numeric = v, 'cash + UPI + other = total';
  select coalesce(sum(grand_total), 0) into v from public.credit_notes where status = 'issued' and note_date between v_from and v_to;
  assert (s ->> 'returns')::numeric = v, 'returns';

  -- 3. categories
  assert (s -> 'gst' ->> 'total')::numeric + (s -> 'nongst' ->> 'total')::numeric = (s ->> 'total')::numeric, 'GST + non-GST = total';
  assert (s -> 'gst' ->> 'invoices')::int + (s -> 'nongst' ->> 'invoices')::int = (s ->> 'invoices')::int, 'counts add up';
  assert (s -> 'b2b' ->> 'total')::numeric <= (s -> 'gst' ->> 'total')::numeric, 'GST shops are inside GST';
  select coalesce(sum(grand_total), 0) into v from public.invoices
   where status = 'issued' and not is_opening and invoice_date between v_from and v_to
     and cgst_total + sgst_total + igst_total > 0 and coalesce(retailer_snapshot ->> 'gstin', '') <> '';
  assert (s -> 'b2b' ->> 'total')::numeric = v, 'GST shops: bills carrying a GSTIN';
  assert (k ->> 'gst')::numeric + (k ->> 'nongst')::numeric + (k ->> 'not_applied')::numeric = (k ->> 'total')::numeric, 'collections by bill add up';
  assert (k ->> 'b2b')::numeric <= (k ->> 'gst')::numeric, 'GST-shop collections are inside GST';
  assert (k ->> 'not_applied')::numeric >= 0, 'never more applied than received';

  -- 5. salesmen (Office included) add up to the whole
  select sum((x ->> 'sales')::numeric) into v from jsonb_array_elements(c -> 'salesmen') x;
  assert v = (s ->> 'total')::numeric, format('salesmen sales %s <> %s', v, s ->> 'total');
  select sum((x ->> 'collections')::numeric) into v from jsonb_array_elements(c -> 'salesmen') x;
  assert v = (k ->> 'total')::numeric, format('salesmen collections %s <> %s', v, k ->> 'total');
  select sum((x ->> 'coll_gst')::numeric + (x ->> 'coll_nongst')::numeric) into v from jsonb_array_elements(c -> 'salesmen') x;
  assert v = (k ->> 'gst')::numeric + (k ->> 'nongst')::numeric, 'salesmen collections by bill';

  select x into v_one from jsonb_array_elements(c -> 'salesmen') x
   where x ->> 'id' is not null and ((x ->> 'sales')::numeric > 0 or (x ->> 'collections')::numeric > 0) limit 1;
  if v_one is not null then
    v_id := (v_one ->> 'id')::uuid;
    c := public.command_center(v_from, v_to, v_id);
    assert (c -> 'sales' ->> 'total')::numeric = (v_one ->> 'sales')::numeric, 'his view: sales';
    assert (c -> 'collections' ->> 'total')::numeric = (v_one ->> 'collections')::numeric, 'his view: collections';
    assert jsonb_array_length(c -> 'transactions') = least((v_one ->> 'invoices')::int + (v_one ->> 'payments')::int, 600), 'his documents';
  end if;

  -- 6. previous period
  c := public.command_center(v_to - 6, v_to);
  assert (c ->> 'prev_from')::date = v_to - 13 and (c ->> 'prev_to')::date = v_to - 7, 'previous 7 days';
  select coalesce(sum(grand_total), 0) into v from public.invoices
   where status = 'issued' and not is_opening and invoice_date between v_to - 13 and v_to - 7;
  assert (c -> 'sales' -> 'prev' ->> 'total')::numeric = v, 'previous period sales';
  assert jsonb_array_length(c -> 'series') = 7, 'one point a day';

  begin
    perform public.command_center(v_to, v_to - 1);
    raise exception 'took an end before the start' using errcode = 'ZZ999';
  exception when raise_exception then if sqlerrm not like 'Choose a start date%' then raise; end if;
  end;
end $$;
reset role;

\echo 'w2 command center: all passed'
