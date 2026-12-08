-- =============================================================================
-- CA portal (0046)
--
-- Decided 8-Dec-2026: the company's chartered accountant gets his own login to
-- file GST returns. He sees only:
--   * GST sales documents — CONQRETE invoices (issued and cancelled) and credit
--     notes, split into shops with a GST number and shops without;
--   * GST purchases — CONQRETE supplier bills (received) and returns to
--     suppliers.
-- BLUEI is a non-GST brand and stays hidden. Opening balances (not invoices)
-- are left out.
--
-- How it is kept to that:
--   1. A CA is not an "active user" for any existing permission:
--      is_active_user() is false for him, and every role list (has_role) leaves
--      him out, so no table, view or storage object opens to him (deny by
--      default; tests/db/u5_ca_portal_test.sql checks every table and view).
--   2. Everything he sees comes from two functions made for him:
--        ca_gst_period(from, to)   the documents of a period, as JSON
--        ca_document_ok(kind, id)  may this PDF be shown to him?
--      The Super Admin and Managers may call them too (to see what the CA sees).
--   3. next_retailer_code() refuses a CA (it moves a number series), and the
--      people list (tenant_people) shows him only himself.
--
-- A brand is a GST brand when any of its products carries GST (the same rule
-- the invoice PDF uses).
--
-- Rollback: supabase/rollback/20261208000046_to_0045_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. The CA is not an active user of the existing modules
-- -----------------------------------------------------------------------------
create or replace function public.is_active_user()
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.current_app_role() <> 'ca', false)
$$;

create or replace function public.next_retailer_code()
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := public.current_tenant_id();
  v_value  integer;
  v_prefix text;
begin
  if v_tenant is null then
    raise exception 'No organization selected' using errcode = '42501';
  end if;
  if public.has_role('ca') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  insert into public.number_series (tenant_id, doc_type, fy) values (v_tenant, 'RETAILER', 'ALL')
  on conflict (tenant_id, doc_type, fy) do nothing;
  update public.number_series set next_value = next_value + 1
   where tenant_id = v_tenant and doc_type = 'RETAILER' and fy = 'ALL'
  returning next_value - 1 into v_value;
  select doc_prefix into v_prefix from public.company_settings where tenant_id = v_tenant;
  return coalesce(v_prefix, 'DOC') || '-R-' || lpad(v_value::text, 4, '0');
end $$;

-- The people list: a CA sees only himself. Staff, and jobs that run without
-- a signed-in user, see everyone as before.
create or replace view public.tenant_people as
select p.id, p.full_name, p.email, p.phone, m.role, m.is_active, m.can_reimburse, p.share_location,
       p.created_at, m.tenant_id
  from public.profiles p
  join public.tenant_members m on m.user_id = p.id and m.tenant_id = public.current_tenant_id()
 where coalesce(public.current_app_role()::text, '') <> 'ca' or p.id = auth.uid();

-- -----------------------------------------------------------------------------
-- 2. GST brands
-- -----------------------------------------------------------------------------
create or replace function public.gst_brand_ids()
returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(b.id), '{}')
    from public.brands b
   where exists (select 1 from public.products p where p.brand_id = b.id and p.gst_rate > 0)
$$;
revoke all on function public.gst_brand_ids() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. The CA's documents for a period
-- -----------------------------------------------------------------------------
create or replace function public.ca_gst_period(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = public as $function$
declare
  v_brands uuid[];
  v_out    jsonb;
begin
  if not public.has_role('ca', 'super_admin', 'manager') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then
    raise exception 'Choose a period of up to three months' using errcode = 'P0001';
  end if;
  v_brands := public.gst_brand_ids();

  with inv as (
    select i.* from public.invoices i
     where i.brand_id = any (v_brands) and not i.is_opening
       and i.invoice_date between p_from and p_to
  ), cn as (
    select c.*, i.invoice_no, i.invoice_date as inv_date, i.retailer_snapshot as inv_snap,
           i.place_of_supply, i.is_igst, i.grand_total as inv_total
      from public.credit_notes c join public.invoices i on i.id = c.invoice_id
     where coalesce(c.brand_id, i.brand_id) = any (v_brands) and not i.is_opening
       and c.note_date between p_from and p_to
  ), inv_rates as (
    select l.invoice_id, jsonb_agg(jsonb_build_object('rt', l.gst_rate, 'txval', l.txval, 'camt', l.camt, 'samt', l.samt, 'iamt', l.iamt) order by l.gst_rate) r
      from (select invoice_id, gst_rate, sum(taxable_value) txval, sum(cgst) camt, sum(sgst) samt, sum(igst) iamt
              from public.invoice_lines where invoice_id in (select id from inv) group by 1, 2) l
     group by 1
  ), cn_rates as (
    select l.credit_note_id, jsonb_agg(jsonb_build_object('rt', l.gst_rate, 'txval', l.txval, 'camt', l.camt, 'samt', l.samt, 'iamt', l.iamt) order by l.gst_rate) r
      from (select cl.credit_note_id, il.gst_rate, sum(cl.taxable_value) txval, sum(cl.cgst) camt, sum(cl.sgst) samt, sum(cl.igst) iamt
              from public.credit_note_lines cl join public.invoice_lines il on il.id = cl.invoice_line_id
             where cl.credit_note_id in (select id from cn) group by 1, 2) l
     group by 1
  ), hsn as (
    -- Items sold less items returned, per HSN, rate and unit; shops with and
    -- without a GST number apart (Table 12 has a B2B and a B2C part). A line
    -- billed before its product had an HSN code takes the product's code now.
    select b2b, hsn_sc, rt, uqc, min(descr) descr, sum(qty) qty, sum(txval) txval, sum(camt) camt, sum(samt) samt, sum(iamt) iamt
      from (
        select coalesce(i.retailer_snapshot ->> 'gstin', '') <> '' b2b, coalesce(nullif(l.hsn_code, ''), pr.hsn_code, '') hsn_sc, l.gst_rate rt, l.unit_code uqc,
               l.product_name descr, l.qty, l.taxable_value txval, l.cgst camt, l.sgst samt, l.igst iamt
          from public.invoice_lines l join inv i on i.id = l.invoice_id
          left join public.products pr on pr.id = l.product_id
         where i.status = 'issued'
        union all
        select coalesce(c.inv_snap ->> 'gstin', '') <> '', coalesce(nullif(il.hsn_code, ''), pr.hsn_code, ''), il.gst_rate, il.unit_code,
               il.product_name, -cl.qty, -cl.taxable_value, -cl.cgst, -cl.sgst, -cl.igst
          from public.credit_note_lines cl
          join cn c on c.id = cl.credit_note_id
          join public.invoice_lines il on il.id = cl.invoice_line_id
          left join public.products pr on pr.id = il.product_id
         where c.status = 'issued'
      ) x
     group by 1, 2, 3, 4
  ), pur as (
    select p.*, s.name supplier_name, s.gstin supplier_gstin, s.state_code supplier_state
      from public.purchases p join public.suppliers s on s.id = p.supplier_id
     where p.brand_id = any (v_brands) and p.status = 'received'
       and p.supplier_bill_date between p_from and p_to
  ), pret as (
    select r.*, s.name supplier_name, s.gstin supplier_gstin, p.supplier_bill_no, p.supplier_bill_date, p.is_igst
      from public.purchase_returns r
      join public.purchases p on p.id = r.purchase_id
      join public.suppliers s on s.id = r.supplier_id
     where r.brand_id = any (v_brands) and r.return_date between p_from and p_to
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'company', (select jsonb_build_object('legal_name', legal_name, 'gstin', gstin, 'state_code', state_code)
                  from public.company_settings where tenant_id = public.current_tenant_id()),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object(
        'id', i.id, 'no', i.invoice_no, 'date', i.invoice_date, 'status', i.status,
        'shop', i.retailer_snapshot ->> 'shop_name', 'city', i.retailer_snapshot ->> 'billing_city',
        'gstin', nullif(i.retailer_snapshot ->> 'gstin', ''), 'pos', i.place_of_supply, 'igst', i.is_igst,
        'taxable', i.taxable_total, 'cgst', i.cgst_total, 'sgst', i.sgst_total, 'igst_amt', i.igst_total,
        'round_off', i.round_off, 'total', i.grand_total, 'cancel_reason', i.cancel_reason,
        'rates', coalesce(r.r, '[]'::jsonb)) order by i.invoice_date, i.invoice_no)
        from inv i left join inv_rates r on r.invoice_id = i.id), '[]'::jsonb),
    'credit_notes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'no', c.credit_note_no, 'date', c.note_date, 'status', c.status, 'reason', c.reason,
        'invoice_no', c.invoice_no, 'invoice_date', c.inv_date, 'invoice_total', c.inv_total,
        'shop', c.inv_snap ->> 'shop_name', 'gstin', nullif(c.inv_snap ->> 'gstin', ''),
        'pos', c.place_of_supply, 'igst', c.is_igst,
        'taxable', c.taxable_total, 'cgst', c.cgst_total, 'sgst', c.sgst_total, 'igst_amt', c.igst_total,
        'total', c.grand_total, 'rates', coalesce(r.r, '[]'::jsonb)) order by c.note_date, c.credit_note_no)
        from cn c left join cn_rates r on r.credit_note_id = c.id), '[]'::jsonb),
    'hsn', coalesce((select jsonb_agg(jsonb_build_object(
        'b2b', h.b2b, 'hsn', h.hsn_sc, 'desc', h.descr, 'uqc', h.uqc, 'qty', h.qty, 'rt', h.rt,
        'txval', h.txval, 'camt', h.camt, 'samt', h.samt, 'iamt', h.iamt) order by h.b2b desc, h.hsn_sc, h.rt)
        from hsn h), '[]'::jsonb),
    'purchases', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'no', p.purchase_no, 'bill_no', p.supplier_bill_no, 'bill_date', p.supplier_bill_date,
        'supplier', p.supplier_name, 'gstin', p.supplier_gstin, 'state', p.supplier_state, 'igst', p.is_igst,
        'taxable', p.taxable_total, 'cgst', p.cgst_total, 'sgst', p.sgst_total, 'igst_amt', p.igst_total,
        'other', p.other_charges + p.round_off, 'total', p.grand_total) order by p.supplier_bill_date, p.supplier_bill_no)
        from pur p), '[]'::jsonb),
    'purchase_returns', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'no', r.return_no, 'date', r.return_date, 'bill_no', r.supplier_bill_no, 'bill_date', r.supplier_bill_date,
        'supplier', r.supplier_name, 'gstin', r.supplier_gstin, 'igst', r.is_igst, 'reason', r.reason,
        'taxable', r.taxable_total, 'cgst', r.cgst_total, 'sgst', r.sgst_total, 'igst_amt', r.igst_total,
        'total', r.grand_total) order by r.return_date, r.return_no)
        from pret r), '[]'::jsonb)
  ) into v_out;
  return v_out;
end $function$;
revoke all on function public.ca_gst_period(date, date) from public, anon;
grant execute on function public.ca_gst_period(date, date) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. May this PDF be shown in the CA portal?
-- -----------------------------------------------------------------------------
create or replace function public.ca_document_ok(p_kind text, p_id uuid)
returns boolean
language plpgsql stable security definer set search_path = public as $function$
declare v_brands uuid[];
begin
  if not public.has_role('ca', 'super_admin', 'manager') then
    return false;
  end if;
  v_brands := public.gst_brand_ids();
  return case p_kind
    when 'invoice' then exists (
      select 1 from public.invoices i where i.id = p_id and i.brand_id = any (v_brands) and not i.is_opening)
    when 'credit-note' then exists (
      select 1 from public.credit_notes c join public.invoices i on i.id = c.invoice_id
       where c.id = p_id and coalesce(c.brand_id, i.brand_id) = any (v_brands) and not i.is_opening)
    when 'purchase-order' then exists (
      select 1 from public.purchases p where p.id = p_id and p.brand_id = any (v_brands) and p.status = 'received')
    else false
  end;
end $function$;
revoke all on function public.ca_document_ok(text, uuid) from public, anon;
grant execute on function public.ca_document_ok(text, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Owner-rights functions run as app_definer (tenant fence, no RLS bypass)
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.gst_brand_ids() owner to app_definer;
alter function public.ca_gst_period(date, date) owner to app_definer;
alter function public.ca_document_ok(text, uuid) owner to app_definer;
revoke create on schema public from app_definer;
