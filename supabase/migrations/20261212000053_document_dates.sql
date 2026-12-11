-- =============================================================================
-- Choose the date of a quotation and an invoice when making it (0053)
--
-- Asked by Jay 12 Dec 2026: Super Admin, Manager and Billing may give a
-- quotation or an invoice any date up to today when they make it.
--   * save_quotation gets p_order_date (new quotation, or edit of one).
--   * confirm_order gets p_invoice_date. The number comes from the date's
--     financial year and the due date follows the date. A salesman's invoice
--     (salesman app) is always dated today.
--   * Never in the future. A date other than today is logged as an
--     'invoice_date' audit row, so it shows under Changes on the invoice.
-- Without the new argument both behave exactly as before.
-- The old functions are dropped, not overloaded, so calls by name still find
-- exactly one function.
--
-- Rollback: supabase/rollback/20261212000053_to_0052_down.sql
-- =============================================================================
drop function public.save_quotation(uuid, uuid, integer, text, jsonb, uuid, uuid, boolean);
-- The repository (and production) have confirm_order(uuid, boolean, boolean) from
-- 0049. Staging still carries the 5-argument one of the unreleased 0042 branch
-- (invoice date + reason); whichever is there goes, so exactly one is left.
drop function if exists public.confirm_order(uuid, boolean, boolean);
drop function if exists public.confirm_order(uuid, boolean, boolean, date, text);

CREATE OR REPLACE FUNCTION public.save_quotation(p_order_id uuid, p_retailer_id uuid, p_credit_days integer, p_notes text, p_lines jsonb, p_client_uuid uuid DEFAULT NULL::uuid, p_salesman uuid DEFAULT NULL::uuid, p_no_salesman boolean DEFAULT false, p_order_date date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role   public.app_role := public.current_app_role();
  v_order  public.orders%rowtype;
  v_id     uuid;
  v_line   jsonb;
  v_prod   record;
  v_no     integer := 0;
  v_price  numeric;
  v_disc   numeric;
  v_qty    numeric;
  v_max    numeric;
  v_bmax   numeric;
  v_c      record;
  v_sub    numeric := 0;
  v_dsc    numeric := 0;
  v_txb    numeric := 0;
  v_tax    numeric := 0;
  v_grand  numeric;
  v_sm     uuid;
  v_pick   boolean := p_salesman is not null or coalesce(p_no_salesman, false);
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_role is null or v_role = 'warehouse' then
    raise exception 'Your role cannot create orders' using errcode = '42501';
  end if;
  if not public.can_see_retailer(p_retailer_id) then
    raise exception 'Retailer not found' using errcode = '42501';
  end if;
  if (select status from public.retailers where id = p_retailer_id) in ('blocked', 'inactive') then
    raise exception 'This retailer account is blocked or inactive' using errcode = 'P0001';
  end if;
  if coalesce(jsonb_array_length(p_lines), 0) = 0 then
    raise exception 'Add at least one product' using errcode = 'P0001';
  end if;
  if p_credit_days is null or p_credit_days < 0 or p_credit_days > 365 then
    raise exception 'Credit period must be 0–365 days' using errcode = 'P0001';
  end if;
  -- 0051: whose target the order counts in
  if v_pick then
    if v_role not in ('super_admin', 'manager') then
      raise exception 'Only a Manager or Super Admin can choose the salesman' using errcode = '42501';
    end if;
    if p_salesman is not null and p_no_salesman then
      raise exception 'Choose a salesman or Office, not both' using errcode = 'P0001';
    end if;
    if p_salesman is not null and not public.is_active_salesman(p_salesman) then
      raise exception 'Choose an active salesman' using errcode = 'P0001';
    end if;
  end if;
  -- 0053: the office may date the quotation (any day up to today)
  if p_order_date is not null and p_order_date <> v_today then
    if v_role not in ('super_admin', 'manager', 'billing') then
      raise exception 'Only the office can choose the quotation date' using errcode = '42501';
    end if;
    if p_order_date > v_today then
      raise exception 'The quotation date cannot be in the future' using errcode = 'P0001';
    end if;
  end if;
  v_sm := case when v_role = 'salesman' then auth.uid()
               when v_pick then p_salesman
               else public.shop_salesman(p_retailer_id) end;
  select salesman_max_discount, billing_max_discount into v_max, v_bmax from public.company_settings where id = 1;

  if p_order_id is null and p_client_uuid is not null then
    select id into v_id from public.orders where client_uuid = p_client_uuid;
    if v_id is not null then return v_id; end if;   -- double submit / offline replay
  end if;

  if p_order_id is null then
    insert into public.orders (order_no, order_date, retailer_id, credit_days, notes, salesman_id, client_uuid, created_by)
    values (public.next_document_number('ORD'), coalesce(p_order_date, v_today), p_retailer_id, p_credit_days, nullif(trim(p_notes), ''),
            v_sm,
            p_client_uuid, auth.uid())
    returning id into v_id;
  else
    select * into v_order from public.orders where id = p_order_id for update;
    if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
    if v_order.status <> 'quotation' then
      raise exception 'Only quotations can be edited (this order is %)', v_order.status using errcode = 'P0001';
    end if;
    if v_role = 'salesman' and v_order.created_by <> auth.uid() then
      raise exception 'You can only edit your own quotations' using errcode = '42501';
    end if;
    update public.orders
       set retailer_id = p_retailer_id, credit_days = p_credit_days, notes = nullif(trim(p_notes), ''),
           order_date = coalesce(p_order_date, order_date),
           salesman_id = case when v_pick then v_sm else salesman_id end
     where id = p_order_id;
    delete from public.order_lines where order_id = p_order_id;
    v_id := p_order_id;
  end if;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_no := v_no + 1;
    select id, name, retailer_price, retailer_price_mode, gst_rate, is_active
      into v_prod from public.products where id = (v_line ->> 'product_id')::uuid;
    if not found or not v_prod.is_active then
      raise exception 'Product on line % is not available', v_no using errcode = 'P0001';
    end if;
    v_qty := (v_line ->> 'qty')::numeric;
    if v_qty is null or v_qty <= 0 then
      raise exception 'Quantity for % must be more than zero', v_prod.name using errcode = 'P0001';
    end if;
    v_price := v_prod.retailer_price;
    if v_role in ('super_admin', 'manager') and nullif(v_line ->> 'unit_price', '') is not null then
      v_price := (v_line ->> 'unit_price')::numeric;
      if v_price < 0 then raise exception 'Price cannot be negative' using errcode = 'P0001'; end if;
    end if;
    v_disc := coalesce(nullif(v_line ->> 'discount_pct', '')::numeric, 0);
    if v_disc < 0 or v_disc > 100 then raise exception 'Discount must be 0–100%%' using errcode = 'P0001'; end if;
    if (v_role = 'salesman' and v_disc > v_max) or (v_role = 'billing' and v_disc > v_bmax) then
      raise exception 'You can give at most % percent discount (line: %)', trim_scale(case when v_role = 'billing' then v_bmax else v_max end), v_prod.name using errcode = 'P0001';
    end if;

    select * into v_c from public.calc_line(v_qty, v_price, v_prod.retailer_price_mode, v_disc, v_prod.gst_rate);
    insert into public.order_lines (order_id, line_no, product_id, qty, unit_price, price_mode, discount_pct,
                                    discount_amount, gst_rate, taxable_value, tax_amount, line_total)
    values (v_id, v_no, v_prod.id, v_qty, v_price, v_prod.retailer_price_mode, v_disc,
            v_c.discount, v_prod.gst_rate, v_c.taxable, v_c.tax, v_c.taxable + v_c.tax);
    v_sub := v_sub + v_c.gross;
    v_dsc := v_dsc + v_c.discount;
    v_txb := v_txb + v_c.taxable;
    v_tax := v_tax + v_c.tax;
  end loop;

  v_grand := round(v_txb + v_tax, 0);
  update public.orders
     set subtotal = v_sub, discount_total = v_dsc, taxable_total = v_txb, tax_total = v_tax,
         round_off = v_grand - (v_txb + v_tax), grand_total = v_grand
   where id = v_id;
  return v_id;
end $function$;

create or replace function public.confirm_order(p_order_id uuid, p_override_credit boolean default false, p_override_stock boolean default false,
                                                p_invoice_date date default null)
returns uuid language plpgsql security definer set search_path = public as $function$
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
  v_cg     numeric;
  v_sg     numeric;
  v_ig     numeric;
begin
  if not public.has_role('super_admin', 'manager', 'billing') then
    -- 0049: a salesman invoices his own quotation, on today's date, without overrides
    if not (public.has_role('salesman')
            and exists (select 1 from public.orders o where o.id = p_order_id
                          and (o.salesman_id = auth.uid() or o.created_by = auth.uid()))) then
      raise exception 'Only office staff can confirm invoices' using errcode = '42501';
    end if;
    if not coalesce((select salesman_can_invoice from public.company_settings limit 1), true) then
      raise exception 'Invoices are made by the office. Your quotation is with them.' using errcode = '42501', hint = 'SALESMAN_INVOICE_OFF';
    end if;
    if p_override_credit or p_override_stock then
      raise exception 'Only a Manager can invoice past the stock or credit limit. Leave it as a quotation for the office.' using errcode = '42501';
    end if;
  end if;

  -- 0053: the office may date the invoice (any day up to today); a salesman's
  -- invoice is dated today. The number series and due date follow the date.
  v_date := coalesce(p_invoice_date, v_today);
  if v_date <> v_today then
    if not public.has_role('super_admin', 'manager', 'billing') then
      raise exception 'Only the office can choose the invoice date' using errcode = '42501';
    end if;
    if v_date > v_today then
      raise exception 'The invoice date cannot be in the future' using errcode = 'P0001';
    end if;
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

  -- 0053: a date other than today is logged, and shows under Changes on the invoice
  if v_date <> v_today then
    insert into public.audit_log (table_name, record_id, action, old_data, new_data, changed_by, brand_id)
    values ('invoice_date', v_inv::text, 'UPDATE',
            jsonb_build_object('invoice_date', v_today, 'due_date', v_today + v_order.credit_days),
            jsonb_build_object('invoice_date', v_date, 'due_date', v_date + v_order.credit_days,
                               'reason', 'Dated when the invoice was made', 'at_billing', true),
            auth.uid(), v_order.brand_id);
  end if;

  -- Use any advance / unallocated money the retailer already paid.
  perform public.allocate_unallocated(v_ret.id);
  return v_inv;
end $function$;

revoke all on function public.save_quotation(uuid, uuid, integer, text, jsonb, uuid, uuid, boolean, date) from public, anon;
grant execute on function public.save_quotation(uuid, uuid, integer, text, jsonb, uuid, uuid, boolean, date) to authenticated;
revoke all on function public.confirm_order(uuid, boolean, boolean, date) from public, anon;
grant execute on function public.confirm_order(uuid, boolean, boolean, date) to authenticated;

-- Owners: the definer functions run inside the tenant fence
grant create on schema public to app_definer;
alter function public.save_quotation(uuid, uuid, integer, text, jsonb, uuid, uuid, boolean, date) owner to app_definer;
alter function public.confirm_order(uuid, boolean, boolean, date) owner to app_definer;
revoke create on schema public from app_definer;

do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0053 check failed: owner-rights function outside the fence';
  end if;
  if (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('save_quotation', 'confirm_order')) <> 2 then
    raise exception '0053 check failed: exactly one save_quotation and one confirm_order';
  end if;
end $$;
