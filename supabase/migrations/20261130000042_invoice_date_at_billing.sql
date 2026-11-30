-- =============================================================================
-- Invoice date chosen at billing (0042)
--
-- confirm_order always dated the invoice today. Decided 30-Nov-2026: whoever
-- confirms an invoice (Super Admin, Manager, Billing) may date it earlier when
-- billing late:
--   * not in the future, and within the current financial year;
--   * not before the brand's last invoice of this year, so invoice numbers and
--     dates keep the same order (an older date can still be set afterwards with
--     change_invoice_date, 0041);
--   * a reason is required, logged as an audit_log 'invoice_date' row
--     (at_billing: true) that shows under Changes on the invoice.
-- The number, financial year and due date follow the chosen date. Without a
-- date (every caller so far) nothing changes.
--
-- The old three-argument function is replaced, not overloaded, so a call by
-- name with three arguments resolves to the new one.
--
-- Rollback: supabase/rollback/20261130000042_to_0041_down.sql
-- =============================================================================
drop function if exists public.confirm_order(uuid, boolean, boolean);

create or replace function public.confirm_order(p_order_id uuid, p_override_credit boolean default false, p_override_stock boolean default false,
                                                p_invoice_date date default null, p_date_reason text default null)
returns uuid
language plpgsql security definer set search_path = public as $function$
declare
  v_order  public.orders%rowtype;
  v_ret    public.retailers%rowtype;
  v_state  char(2);
  v_igst   boolean;
  v_inv    uuid;
  v_short  text;
  v_out    numeric;
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_date   date;
  v_last   date;
  v_cg     numeric;
  v_sg     numeric;
  v_ig     numeric;
begin
  if not public.has_role('super_admin', 'manager', 'billing') then
    raise exception 'Only office staff can confirm invoices' using errcode = '42501';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  select id into v_inv from public.invoices where order_id = p_order_id;
  if v_inv is not null then return v_inv; end if;          -- already invoiced: no duplicate
  if v_order.status <> 'quotation' then
    raise exception 'This order is % and cannot be invoiced', v_order.status using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.order_lines where order_id = p_order_id) then
    raise exception 'The order has no products' using errcode = 'P0001';
  end if;

  -- Invoice date: today, or an earlier day of this financial year when billing
  -- late. Never before the brand's last invoice, so numbers and dates stay in
  -- the same order; an older date is set afterwards with change_invoice_date.
  v_date := coalesce(p_invoice_date, v_today);
  if v_date <> v_today then
    if v_date > v_today then
      raise exception 'The invoice date cannot be in the future' using errcode = 'P0001';
    end if;
    if public.fy_label(v_date) <> public.fy_label(v_today) then
      raise exception 'The invoice date must be in this financial year (%)', public.fy_label(v_today) using errcode = 'P0001';
    end if;
    select max(invoice_date) into v_last
      from public.invoices
     where brand_id is not distinct from v_order.brand_id and not is_opening and fy = public.fy_label(v_today);
    if v_last is not null and v_date < v_last then
      raise exception 'The last invoice of this brand is dated %; a new invoice cannot be dated before it', to_char(v_last, 'DD Mon YYYY')
        using errcode = 'P0001', hint = 'DATE_BEFORE_LAST';
    end if;
    if coalesce(trim(p_date_reason), '') = '' then
      raise exception 'Enter why the invoice is dated %', to_char(v_date, 'DD Mon YYYY') using errcode = 'P0001';
    end if;
  end if;

  select * into v_ret from public.retailers where id = v_order.retailer_id;
  if v_ret.status in ('blocked', 'inactive', 'on_hold') then
    raise exception 'Retailer account is %. Change the account status before invoicing.', v_ret.status using errcode = 'P0001';
  end if;

  -- Lock products (fixed order avoids deadlocks), then check availability.
  perform 1 from public.products where id in (select product_id from public.order_lines where order_id = p_order_id)
   order by id for update;
  select string_agg(format('%s (needed %s, available %s)', p.name, trim_scale(l.need),
                           trim_scale(public.product_available(l.product_id))), '; ' order by p.name)
    into v_short
    from (select product_id, sum(qty) as need from public.order_lines where order_id = p_order_id group by product_id) l
    join public.products p on p.id = l.product_id
   where public.product_available(l.product_id) < l.need;
  if v_short is not null and not (p_override_stock and public.has_role('super_admin', 'manager')) then
    raise exception 'Not enough stock: %', v_short using errcode = 'P0001', hint = 'STOCK_SHORT';
  end if;

  -- Credit limit (0 = no limit). The shop's credit is spent on this invoice
  -- straight away, so it counts against what is owed.
  if v_ret.credit_limit > 0 then
    select coalesce(sum(public.invoice_open_amount(id)), 0) into v_out
      from public.invoices where retailer_id = v_ret.id and status = 'issued';
    v_out := v_out - public.shop_credit(v_ret.id);
    if v_out + v_order.grand_total > v_ret.credit_limit
       and not (p_override_credit and public.has_role('super_admin', 'manager')) then
      raise exception 'Credit limit exceeded: outstanding ₹%, this invoice ₹%, limit ₹%',
        trim_scale(v_out), trim_scale(v_order.grand_total), trim_scale(v_ret.credit_limit)
        using errcode = 'P0001', hint = 'CREDIT_LIMIT';
    end if;
  end if;

  select coalesce(state_code, '27') into v_state from public.company_settings where id = 1;
  v_igst := v_ret.billing_state_code <> v_state;
  select coalesce(sum(case when v_igst then 0 else round(tax_amount / 2, 2) end), 0),
         coalesce(sum(case when v_igst then 0 else tax_amount - round(tax_amount / 2, 2) end), 0),
         coalesce(sum(case when v_igst then tax_amount else 0 end), 0)
    into v_cg, v_sg, v_ig
    from public.order_lines where order_id = p_order_id;

  insert into public.invoices (
    invoice_no, fy, order_id, retailer_id, invoice_date, credit_days, due_date, place_of_supply, is_igst,
    retailer_snapshot, subtotal, discount_total, taxable_total, cgst_total, sgst_total, igst_total,
    round_off, grand_total, created_by)
  values (
    public.brand_document_number(v_order.brand_id, 'INV', v_date), public.fy_label(v_date), p_order_id, v_ret.id, v_date,
    v_order.credit_days, v_date + v_order.credit_days, v_ret.billing_state_code, v_igst,
    jsonb_build_object(
      'code', v_ret.code, 'shop_name', v_ret.shop_name, 'owner_name', v_ret.owner_name, 'mobile', v_ret.mobile,
      'gstin', v_ret.gstin, 'billing_address', v_ret.billing_address, 'billing_city', v_ret.billing_city,
      'billing_pincode', v_ret.billing_pincode, 'state_code', v_ret.billing_state_code,
      'delivery_address', coalesce(v_ret.delivery_address, v_ret.billing_address),
      'delivery_city', coalesce(v_ret.delivery_city, v_ret.billing_city),
      'delivery_pincode', coalesce(v_ret.delivery_pincode, v_ret.billing_pincode)),
    v_order.subtotal, v_order.discount_total, v_order.taxable_total, v_cg, v_sg, v_ig,
    v_order.round_off, v_order.grand_total, auth.uid())
  returning id into v_inv;

  insert into public.invoice_lines (invoice_id, line_no, product_id, product_name, sku, hsn_code, unit_code, qty,
    unit_price, price_mode, discount_pct, discount_amount, taxable_value, gst_rate, cgst, sgst, igst, line_total, unit_cost)
  select v_inv, l.line_no, l.product_id, p.name, p.sku, p.hsn_code, p.unit_code, l.qty,
         l.unit_price, l.price_mode, l.discount_pct, l.discount_amount, l.taxable_value, l.gst_rate,
         case when v_igst then 0 else round(l.tax_amount / 2, 2) end,
         case when v_igst then 0 else l.tax_amount - round(l.tax_amount / 2, 2) end,
         case when v_igst then l.tax_amount else 0 end,
         l.line_total, round(public.product_avg_cost(l.product_id), 4)
    from public.order_lines l join public.products p on p.id = l.product_id
   where l.order_id = p_order_id
   order by l.line_no;

  update public.orders set status = 'invoiced' where id = p_order_id;

  if v_date <> v_today then
    insert into public.audit_log (table_name, record_id, action, old_data, new_data, changed_by, brand_id)
    values ('invoice_date', v_inv::text, 'INSERT',
            jsonb_build_object('invoice_date', v_today, 'due_date', v_today + v_order.credit_days),
            jsonb_build_object('invoice_date', v_date, 'due_date', v_date + v_order.credit_days,
                               'reason', trim(p_date_reason), 'at_billing', true),
            auth.uid(), v_order.brand_id);
  end if;

  -- Use any advance / unallocated money the retailer already paid.
  perform public.allocate_unallocated(v_ret.id);
  return v_inv;
end $function$;

revoke all on function public.confirm_order(uuid, boolean, boolean, date, text) from public, anon;
grant execute on function public.confirm_order(uuid, boolean, boolean, date, text) to authenticated;

grant create on schema public to app_definer;
alter function public.confirm_order(uuid, boolean, boolean, date, text) owner to app_definer;
revoke create on schema public from app_definer;
