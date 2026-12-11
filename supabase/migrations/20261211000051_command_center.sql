-- Sales & Collections Command Center (0051)
--
-- One read-only function that adds up a period on the server, so the page
-- never pulls thousands of rows to total them. Office management only
-- (Super Admin, Manager). Nothing is written; no table changes.
--
-- Rules (the same as the targets and the account statements):
--   Sales        issued invoices by invoice date, bill total with GST.
--                Cancelled invoices and balances carried over from the old
--                system (opening invoices) are left out. Returns (issued
--                credit notes by note date) are shown apart, never netted in
--                silently.
--   GST sale     an invoice with GST on it (CGST + SGST + IGST > 0).
--   GST shop     a GST sale whose bill carries the shop's GSTIN. A part of
--                GST sales, never added to them.
--   Collection   payments received by payment date (cheques once entered,
--                which Apex does not take). Cancelled / bounced never count.
--                Money a salesman still holds (not verified) counts, as on
--                his target, and is also shown apart.
--   Collection   by what it was applied to: GST bills, non-GST bills (and
--   categories   the GST-shop part of GST bills). Money not applied to any
--                bill (advance, or given back) is shown apart.
--   Salesman     sales: the order's salesman; collections: who the payment
--                counts for (0050). Anything else is "Office".
--   Previous     the same number of days just before the period.

create or replace function public.command_center(p_from date, p_to date, p_salesman uuid default null)
returns jsonb
language plpgsql stable security invoker set search_path = public as $function$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_days  integer;
  v_pfrom date;
  v_pto   date;
  v_out   jsonb;
begin
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Manager or Super Admin can open the Command Center' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Choose a start date on or before the end date' using errcode = 'P0001';
  end if;
  if p_to - p_from > 3700 then
    raise exception 'Choose a period of at most ten years' using errcode = 'P0001';
  end if;
  v_days  := p_to - p_from + 1;
  v_pto   := p_from - 1;
  v_pfrom := p_from - v_days;

  with
  people as (
    select id, full_name, role, is_active from public.tenant_people
  ),
  inv as (
    select i.id, i.invoice_no, i.invoice_date, i.retailer_id, i.grand_total,
           i.cgst_total + i.sgst_total + i.igst_total as tax,
           (i.cgst_total + i.sgst_total + i.igst_total) > 0 as is_gst,
           (i.cgst_total + i.sgst_total + i.igst_total) > 0 and coalesce(i.retailer_snapshot ->> 'gstin', '') <> '' as is_b2b,
           coalesce(i.retailer_snapshot ->> 'shop_name', r.shop_name) as shop_name,
           o.salesman_id
      from public.invoices i
      join public.orders o on o.id = i.order_id
      left join public.retailers r on r.id = i.retailer_id
     where i.status = 'issued' and not coalesce(i.is_opening, false)
       and i.invoice_date between v_pfrom and p_to
       and (p_salesman is null or o.salesman_id = p_salesman)
  ),
  cur_inv as (select * from inv where invoice_date >= p_from),
  pay as (
    select p.id, p.receipt_no, p.payment_date, p.retailer_id, p.amount, p.method, p.verified_at,
           case when pe.role = 'salesman' then p.collected_by end as salesman_id
      from public.payments p
      left join people pe on pe.id = p.collected_by
     where p.status in ('received', 'cheque_pending')
       and p.payment_date between v_pfrom and p_to
       and (p_salesman is null or (p.collected_by = p_salesman))
  ),
  cur_pay as (select * from pay where payment_date >= p_from),
  -- what each payment of the period was applied to
  alloc as (
    select a.payment_id, a.amount,
           ((i.cgst_total + i.sgst_total + i.igst_total) > 0) as is_gst,
           ((i.cgst_total + i.sgst_total + i.igst_total) > 0 and coalesce(i.retailer_snapshot ->> 'gstin', '') <> '') as is_b2b
      from public.payment_allocations a
      join cur_pay cp on cp.id = a.payment_id
      join public.invoices i on i.id = a.invoice_id
  ),
  cn as (
    select c.grand_total
      from public.credit_notes c
      join public.invoices i on i.id = c.invoice_id
      left join public.orders o on o.id = i.order_id
     where c.status = 'issued' and c.note_date between p_from and p_to
       and (p_salesman is null or o.salesman_id = p_salesman)
  ),
  day_series as (
    select d::date as d,
           coalesce((select sum(grand_total) from cur_inv where invoice_date = d::date), 0) as sales,
           (select count(*) from cur_inv where invoice_date = d::date) as invoices,
           coalesce((select sum(amount) from cur_pay where payment_date = d::date), 0) as collection,
           (select count(*) from cur_pay where payment_date = d::date) as payments
      from generate_series(p_from, p_to, interval '1 day') d
  ),
  sm as (
    select coalesce(x.salesman_id::text, 'office') as key, x.salesman_id
      from (select salesman_id from cur_inv union select salesman_id from cur_pay
            union select id from people where role = 'salesman' and is_active and p_salesman is null
            union select id from people where id = p_salesman) x
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'days', v_days,
    'days_so_far', greatest(least(p_to, v_today) - p_from + 1, 0),
    'prev_from', v_pfrom, 'prev_to', v_pto,
    'generated_at', now(),
    'sales', jsonb_build_object(
      'total',     coalesce((select sum(grand_total) from cur_inv), 0),
      'invoices',  (select count(*) from cur_inv),
      'customers', (select count(distinct retailer_id) from cur_inv),
      'tax',       coalesce((select sum(tax) from cur_inv), 0),
      'returns',   coalesce((select sum(grand_total) from cn), 0),
      'returns_count', (select count(*) from cn),
      'gst',       jsonb_build_object('total', coalesce((select sum(grand_total) from cur_inv where is_gst), 0),
                                      'invoices', (select count(*) from cur_inv where is_gst),
                                      'tax', coalesce((select sum(tax) from cur_inv where is_gst), 0)),
      'nongst',    jsonb_build_object('total', coalesce((select sum(grand_total) from cur_inv where not is_gst), 0),
                                      'invoices', (select count(*) from cur_inv where not is_gst)),
      'b2b',       jsonb_build_object('total', coalesce((select sum(grand_total) from cur_inv where is_b2b), 0),
                                      'invoices', (select count(*) from cur_inv where is_b2b),
                                      'shops', (select count(distinct retailer_id) from cur_inv where is_b2b),
                                      'tax', coalesce((select sum(tax) from cur_inv where is_b2b), 0)),
      'prev',      jsonb_build_object('total', coalesce((select sum(grand_total) from inv where invoice_date <= v_pto), 0),
                                      'invoices', (select count(*) from inv where invoice_date <= v_pto))),
    'collections', jsonb_build_object(
      'total',    coalesce((select sum(amount) from cur_pay), 0),
      'payments', (select count(*) from cur_pay),
      'shops',    (select count(distinct retailer_id) from cur_pay),
      'cash',     coalesce((select sum(amount) from cur_pay where method = 'cash'), 0),
      'upi',      coalesce((select sum(amount) from cur_pay where method = 'upi'), 0),
      'other',    coalesce((select sum(amount) from cur_pay where method not in ('cash', 'upi')), 0),
      'unverified', coalesce((select sum(amount) from cur_pay where verified_at is null), 0),
      'gst',      coalesce((select sum(amount) from alloc where is_gst), 0),
      'nongst',   coalesce((select sum(amount) from alloc where not is_gst), 0),
      'b2b',      coalesce((select sum(amount) from alloc where is_b2b), 0),
      'not_applied', coalesce((select sum(amount) from cur_pay), 0) - coalesce((select sum(amount) from alloc), 0),
      'prev',     jsonb_build_object('total', coalesce((select sum(amount) from pay where payment_date <= v_pto), 0),
                                     'payments', (select count(*) from pay where payment_date <= v_pto))),
    'series', coalesce((select jsonb_agg(jsonb_build_object('d', d, 's', sales, 'n', invoices, 'c', collection, 'p', payments) order by d) from day_series), '[]'::jsonb),
    'salesmen', coalesce((
      select jsonb_agg(row order by (row ->> 'sales')::numeric desc, (row ->> 'collections')::numeric desc)
        from (
          select jsonb_build_object(
                   'id', s.salesman_id,
                   'name', coalesce(pe.full_name, case when s.salesman_id is null then 'Office' else 'Former salesman' end),
                   'active', coalesce(pe.is_active and pe.role = 'salesman', false),
                   'sales',     coalesce((select sum(grand_total) from cur_inv where salesman_id is not distinct from s.salesman_id), 0),
                   'invoices',  (select count(*) from cur_inv where salesman_id is not distinct from s.salesman_id),
                   'customers', (select count(distinct retailer_id) from cur_inv where salesman_id is not distinct from s.salesman_id),
                   'sale_days', (select count(distinct invoice_date) from cur_inv where salesman_id is not distinct from s.salesman_id),
                   'gst',       coalesce((select sum(grand_total) from cur_inv where is_gst and salesman_id is not distinct from s.salesman_id), 0),
                   'nongst',    coalesce((select sum(grand_total) from cur_inv where not is_gst and salesman_id is not distinct from s.salesman_id), 0),
                   'b2b',       coalesce((select sum(grand_total) from cur_inv where is_b2b and salesman_id is not distinct from s.salesman_id), 0),
                   'collections', coalesce((select sum(amount) from cur_pay where salesman_id is not distinct from s.salesman_id), 0),
                   'payments',  (select count(*) from cur_pay where salesman_id is not distinct from s.salesman_id),
                   'coll_gst',    coalesce((select sum(a.amount) from alloc a join cur_pay cp on cp.id = a.payment_id where a.is_gst and cp.salesman_id is not distinct from s.salesman_id), 0),
                   'coll_nongst', coalesce((select sum(a.amount) from alloc a join cur_pay cp on cp.id = a.payment_id where not a.is_gst and cp.salesman_id is not distinct from s.salesman_id), 0),
                   'visits', case when s.salesman_id is null then null else
                     (select count(*) from public.visits v where v.salesman_id = s.salesman_id and v.status = 'completed'
                         and v.planned_date between p_from and p_to) end,
                   'shops_visited', case when s.salesman_id is null then null else
                     (select count(distinct v.retailer_id) from public.visits v where v.salesman_id = s.salesman_id and v.status = 'completed'
                         and v.planned_date between p_from and p_to) end
                 ) as row
            from sm s left join people pe on pe.id = s.salesman_id
        ) t
    ), '[]'::jsonb),
    -- one salesman's documents (his profile), newest first
    'transactions', case when p_salesman is null then null else coalesce((
      select jsonb_agg(t order by (t ->> 'date') desc, (t ->> 'no') desc)
        from (select u.t from (
          select jsonb_build_object('kind', 'invoice', 'id', ci.id, 'date', ci.invoice_date, 'no', ci.invoice_no,
                   'shop', ci.shop_name, 'amount', ci.grand_total, 'tax', ci.tax, 'gst', ci.is_gst,
                   'open', coalesce(b.balance, 0)) as t
            from cur_inv ci left join public.invoice_balances b on b.invoice_id = ci.id
          union all
          select jsonb_build_object('kind', 'payment', 'id', cp.id, 'date', cp.payment_date, 'no', cp.receipt_no,
                   'shop', r.shop_name, 'amount', cp.amount, 'method', cp.method, 'verified', cp.verified_at is not null)
            from cur_pay cp join public.retailers r on r.id = cp.retailer_id
        ) u order by (u.t ->> 'date') desc limit 600) x
    ), '[]'::jsonb) end
  ) into v_out;
  return v_out;
end $function$;

revoke all on function public.command_center(date, date, uuid) from public, anon;
grant execute on function public.command_center(date, date, uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'command_center' and prosecdef) then
    raise exception '0051 check failed: command_center must run with the caller''s permissions';
  end if;
end $$;
