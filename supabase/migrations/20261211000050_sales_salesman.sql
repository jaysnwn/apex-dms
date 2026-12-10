-- Whose target an order or payment counts in (0050)
--
-- A salesman sometimes takes an order or money at a shop and leaves the office
-- to enter it (he was late, or his app had a problem). Entered by the office,
-- it counted for nobody: the order had no salesman and the payment was
-- "collected by" the office person, so his day / week / month target, his
-- app's order list and the dashboard all missed it. (The monthly incentive is
-- not affected either way: it counts by the shops a salesman looks after.)
--
--   1. shop_salesman(): the shop's own salesman, else its route's salesman,
--      when that person is an active salesman. Never for a personal customer.
--   2. save_quotation / record_payment take p_salesman / p_no_salesman.
--      A salesman's own entries stay his. An office entry goes to the shop's
--      salesman; a Manager or Super Admin may pick another salesman or Office.
--      (Billing staff cannot choose: their entries take the shop's salesman.)
--   3. set_sales_salesman(): a Manager or Super Admin moves an existing order
--      or payment to a salesman or to Office, with a reason. Logged in
--      audit_log ('order_salesman' / 'payment_salesman'); the salesman gets a
--      notification. A payment still waiting for verification cannot move:
--      that money is still with the salesman who took it.
--   4. office_entries(): orders and payments of a period that count for no
--      salesman, with the shop's salesman as a suggestion.
-- No existing row is changed.

-- -----------------------------------------------------------------------------
-- 1. Helpers
-- -----------------------------------------------------------------------------
create or replace function public.is_active_salesman(p_user uuid)
returns boolean language sql stable security invoker set search_path = public as $$
  -- tenant_people: this business's members, readable by every office role
  select p_user is not null and exists (
    select 1 from public.tenant_people t
     where t.id = p_user and t.role = 'salesman' and t.is_active)
$$;

create or replace function public.shop_salesman(p_retailer_id uuid)
returns uuid language sql stable security invoker set search_path = public as $$
  select case
    when r.is_personal then null
    when public.is_active_salesman(r.salesman_id) then r.salesman_id
    when public.is_active_salesman(rt.default_salesman_id) then rt.default_salesman_id
  end
    from public.retailers r
    left join public.routes rt on rt.id = r.route_id
   where r.id = p_retailer_id
$$;

revoke all on function public.is_active_salesman(uuid), public.shop_salesman(uuid) from public, anon;
grant execute on function public.is_active_salesman(uuid), public.shop_salesman(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 2. Choosing the salesman while entering (new arguments, so the old
--    signatures are dropped; the calls that leave them out work as before)
-- -----------------------------------------------------------------------------
drop function public.save_quotation(uuid, uuid, integer, text, jsonb, uuid);
drop function public.record_payment(uuid, numeric, public.payment_method, date, text, date, text, text, jsonb, uuid, uuid);

CREATE OR REPLACE FUNCTION public.save_quotation(p_order_id uuid, p_retailer_id uuid, p_credit_days integer, p_notes text, p_lines jsonb, p_client_uuid uuid DEFAULT NULL::uuid, p_salesman uuid DEFAULT NULL::uuid, p_no_salesman boolean DEFAULT false)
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
  -- 0050: whose target the order counts in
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
  v_sm := case when v_role = 'salesman' then auth.uid()
               when v_pick then p_salesman
               else public.shop_salesman(p_retailer_id) end;
  select salesman_max_discount, billing_max_discount into v_max, v_bmax from public.company_settings where id = 1;

  if p_order_id is null and p_client_uuid is not null then
    select id into v_id from public.orders where client_uuid = p_client_uuid;
    if v_id is not null then return v_id; end if;   -- double submit / offline replay
  end if;

  if p_order_id is null then
    insert into public.orders (order_no, retailer_id, credit_days, notes, salesman_id, client_uuid, created_by)
    values (public.next_document_number('ORD'), p_retailer_id, p_credit_days, nullif(trim(p_notes), ''),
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

CREATE OR REPLACE FUNCTION public.record_payment(p_retailer_id uuid, p_amount numeric, p_method payment_method, p_payment_date date DEFAULT NULL::date, p_reference text DEFAULT NULL::text, p_cheque_date date DEFAULT NULL::date, p_bank text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_allocations jsonb DEFAULT NULL::jsonb, p_visit_id uuid DEFAULT NULL::uuid, p_client_uuid uuid DEFAULT NULL::uuid, p_salesman uuid DEFAULT NULL::uuid, p_no_salesman boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id   uuid;
  v_a    jsonb;
  v_amt  numeric;
  v_open numeric;
  v_sum  numeric := 0;
  v_date date := coalesce(p_payment_date, (now() at time zone 'Asia/Kolkata')::date);
  v_office boolean := public.has_role('super_admin', 'manager', 'billing');
  v_pick boolean := p_salesman is not null or coalesce(p_no_salesman, false);
  v_sm   uuid;
begin
  if not (public.has_role('super_admin', 'manager', 'billing')
          or (public.has_role('salesman') and public.can_see_retailer(p_retailer_id))) then
    raise exception 'Not allowed to record payments for this retailer' using errcode = '42501';
  end if;
  -- 0050: whose collection target the money counts in. A salesman's own
  -- collection is his; the office's goes to the shop's salesman unless a
  -- Manager or Super Admin picks another salesman or Office.
  if v_pick then
    if not public.has_role('super_admin', 'manager') then
      raise exception 'Only a Manager or Super Admin can choose the salesman' using errcode = '42501';
    end if;
    if p_salesman is not null and p_no_salesman then
      raise exception 'Choose a salesman or Office, not both' using errcode = 'P0001';
    end if;
    if p_salesman is not null and not public.is_active_salesman(p_salesman) then
      raise exception 'Choose an active salesman' using errcode = 'P0001';
    end if;
  end if;
  v_sm := case when not v_office then auth.uid()
               when v_pick then p_salesman
               else public.shop_salesman(p_retailer_id) end;
  if p_client_uuid is not null then
    select id into v_id from public.payments where client_uuid = p_client_uuid;
    if v_id is not null then return v_id; end if;
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Amount must be more than zero' using errcode = 'P0001'; end if;
  if p_method in ('upi', 'bank_transfer', 'cheque') and coalesce(trim(p_reference), '') = '' then
    raise exception 'Enter the % reference number', case p_method when 'cheque' then 'cheque' when 'upi' then 'UPI' else 'transaction' end
      using errcode = 'P0001';
  end if;
  if v_date > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Payment date cannot be in the future' using errcode = 'P0001';
  end if;

  perform 1 from public.retailers where id = p_retailer_id for update;   -- serialise allocations per retailer

  insert into public.payments (receipt_no, retailer_id, payment_date, amount, method, reference_no, cheque_date, bank_name,
                               status, collected_by, visit_id, notes, client_uuid, created_by)
  values (public.next_document_number('RCPT', v_date), p_retailer_id, v_date, round(p_amount, 2), p_method,
          nullif(trim(p_reference), ''), p_cheque_date, nullif(trim(p_bank), ''),
          (case when p_method = 'cheque' then 'cheque_pending' else 'received' end)::public.payment_status,
          v_sm, p_visit_id, nullif(trim(p_notes), ''), p_client_uuid, auth.uid())
  returning id into v_id;

  if p_allocations is not null and jsonb_array_length(p_allocations) > 0 then
    for v_a in select * from jsonb_array_elements(p_allocations) loop
      v_amt := round((v_a ->> 'amount')::numeric, 2);
      continue when v_amt is null or v_amt <= 0;
      if not exists (select 1 from public.invoices where id = (v_a ->> 'invoice_id')::uuid
                      and retailer_id = p_retailer_id and status = 'issued') then
        raise exception 'Invoice does not belong to this retailer' using errcode = 'P0001';
      end if;
      v_open := public.invoice_open_amount((v_a ->> 'invoice_id')::uuid);
      if v_amt > v_open then
        raise exception 'Allocation ₹% is more than the invoice balance ₹%', trim_scale(v_amt), trim_scale(v_open) using errcode = 'P0001';
      end if;
      v_sum := v_sum + v_amt;
      if v_sum > round(p_amount, 2) then
        raise exception 'Allocations add up to more than the payment' using errcode = 'P0001';
      end if;
      insert into public.payment_allocations (payment_id, invoice_id, amount, is_auto, allocated_by)
      values (v_id, (v_a ->> 'invoice_id')::uuid, v_amt, false, auth.uid());
    end loop;
  else
    perform public.fifo_allocate(v_id);
  end if;
  return v_id;
end $function$;

revoke all on function public.save_quotation(uuid, uuid, integer, text, jsonb, uuid, uuid, boolean) from public, anon;
revoke all on function public.record_payment(uuid, numeric, public.payment_method, date, text, date, text, text, jsonb, uuid, uuid, uuid, boolean) from public, anon;
grant execute on function public.save_quotation(uuid, uuid, integer, text, jsonb, uuid, uuid, boolean) to authenticated;
grant execute on function public.record_payment(uuid, numeric, public.payment_method, date, text, date, text, text, jsonb, uuid, uuid, uuid, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Moving an existing order or payment
-- -----------------------------------------------------------------------------
create or replace function public.set_sales_salesman(p_kind text, p_id uuid, p_salesman uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public as $function$
declare
  v_ord   public.orders%rowtype;
  v_pay   public.payments%rowtype;
  v_inv   record;
  v_old   uuid;
  v_shop  text;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Manager or Super Admin can change the salesman' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter the reason' using errcode = 'P0001'; end if;
  if p_salesman is not null and not public.is_active_salesman(p_salesman) then
    raise exception 'Choose an active salesman' using errcode = 'P0001';
  end if;

  if p_kind = 'order' then
    select * into v_ord from public.orders where id = p_id for update;
    if not found then raise exception 'Order not found' using errcode = 'P0001'; end if;
    if v_ord.status = 'cancelled' then raise exception 'This order is cancelled' using errcode = 'P0001'; end if;
    v_old := v_ord.salesman_id;
    if v_old is not distinct from p_salesman then
      raise exception 'The order already counts for %', coalesce((select full_name from public.profiles where id = p_salesman), 'Office')
        using errcode = 'P0001';
    end if;
    update public.orders set salesman_id = p_salesman where id = p_id;
    insert into public.audit_log (table_name, record_id, action, old_data, new_data, changed_by)
    values ('order_salesman', p_id::text, 'UPDATE',
            jsonb_build_object('salesman_id', v_old),
            jsonb_build_object('salesman_id', p_salesman, 'reason', trim(p_reason)), auth.uid());
    if p_salesman is not null then
      select shop_name into v_shop from public.retailers where id = v_ord.retailer_id;
      select invoice_no, invoice_date, grand_total into v_inv from public.invoices where order_id = p_id and status = 'issued';
      perform public.notify(v_ord.tenant_id, p_salesman, 'order_assigned', 'Order added to your target: ' || v_shop,
        format('%s · %s, entered by the office.', coalesce(v_inv.invoice_no, v_ord.order_no), public.inr_text(coalesce(v_inv.grand_total, v_ord.grand_total))),
        '/m/orders/' || p_id, 'success', 'order:assigned:' || p_id || ':' || p_salesman);
      if v_inv.invoice_date = v_today then
        perform public.notify_targets(v_ord.tenant_id, p_salesman, v_today);
      end if;
    end if;

  elsif p_kind = 'payment' then
    select * into v_pay from public.payments where id = p_id for update;
    if not found then raise exception 'Payment not found' using errcode = 'P0001'; end if;
    if v_pay.status not in ('received', 'cheque_pending') then
      raise exception 'This payment is %', v_pay.status using errcode = 'P0001';
    end if;
    if v_pay.verified_at is null then
      raise exception 'This money is still with the salesman who took it. Verify or reject it first.' using errcode = 'P0001';
    end if;
    v_old := v_pay.collected_by;
    if v_old is not distinct from p_salesman then
      raise exception 'The payment already counts for %', coalesce((select full_name from public.profiles where id = p_salesman), 'Office')
        using errcode = 'P0001';
    end if;
    update public.payments set collected_by = p_salesman where id = p_id;
    insert into public.audit_log (table_name, record_id, action, old_data, new_data, changed_by)
    values ('payment_salesman', p_id::text, 'UPDATE',
            jsonb_build_object('collected_by', v_old),
            jsonb_build_object('collected_by', p_salesman, 'reason', trim(p_reason)), auth.uid());
    if p_salesman is not null then
      select shop_name into v_shop from public.retailers where id = v_pay.retailer_id;
      perform public.notify(v_pay.tenant_id, p_salesman, 'payment_assigned', 'Collection added to your target',
        format('%s from %s (%s), entered by the office.', public.inr_text(v_pay.amount), v_shop, v_pay.receipt_no),
        '/m/collections', 'success', 'payment:assigned:' || p_id || ':' || p_salesman);
      if v_pay.payment_date = v_today then
        perform public.notify_targets(v_pay.tenant_id, p_salesman, v_today);
      end if;
    end if;

  else
    raise exception 'Unknown kind %', p_kind using errcode = '22023';
  end if;
end $function$;
revoke all on function public.set_sales_salesman(text, uuid, uuid, text) from public, anon;
grant execute on function public.set_sales_salesman(text, uuid, uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Office entries: what counts for no salesman in a period
--    Orders by invoice date (quotations by order date); payments received or
--    pending, by payment date. Balances carried over from the old system
--    (opening invoices) are left out. Read with the caller's permissions.
-- -----------------------------------------------------------------------------
create or replace function public.office_entries(p_from date, p_to date)
returns table (kind text, id uuid, doc_no text, doc_date date, retailer_id uuid, shop_name text, city text,
               amount numeric, status text, entered_by text, suggested uuid)
language sql stable security invoker set search_path = public as $$
  select 'order', o.id, coalesce(i.invoice_no, o.order_no), coalesce(i.invoice_date, o.order_date),
         r.id, r.shop_name, r.billing_city, coalesce(i.grand_total, o.grand_total), o.status::text,
         pe.full_name, public.shop_salesman(r.id)
    from public.orders o
    join public.retailers r on r.id = o.retailer_id
    left join public.invoices i on i.order_id = o.id and i.status = 'issued'
    left join public.profiles pe on pe.id = o.created_by
   where public.has_role('super_admin', 'manager', 'billing')
     and o.status <> 'cancelled' and o.salesman_id is null
     and not coalesce(i.is_opening, false)
     and coalesce(i.invoice_date, o.order_date) between p_from and p_to
  union all
  select 'payment', p.id, p.receipt_no, p.payment_date,
         r.id, r.shop_name, r.billing_city, p.amount, p.status::text,
         pe.full_name, public.shop_salesman(r.id)
    from public.payments p
    join public.retailers r on r.id = p.retailer_id
    left join public.profiles pe on pe.id = p.created_by
   where public.has_role('super_admin', 'manager', 'billing')
     and p.status in ('received', 'cheque_pending')
     and not public.is_active_salesman(p.collected_by)
     and p.payment_date between p_from and p_to
   order by 4 desc, 3 desc
$$;
revoke all on function public.office_entries(date, date) from public, anon;
grant execute on function public.office_entries(date, date) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Owners: the definer functions run inside the tenant fence
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.save_quotation(uuid, uuid, integer, text, jsonb, uuid, uuid, boolean) owner to app_definer;
alter function public.record_payment(uuid, numeric, public.payment_method, date, text, date, text, text, jsonb, uuid, uuid, uuid, boolean) owner to app_definer;
alter function public.set_sales_salesman(text, uuid, uuid, text) owner to app_definer;
revoke create on schema public from app_definer;

-- -----------------------------------------------------------------------------
-- 6. Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0050 check failed: owner-rights function outside the fence';
  end if;
  if (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('save_quotation', 'record_payment')) <> 2 then
    raise exception '0050 check failed: exactly one save_quotation and one record_payment';
  end if;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace
              and proname in ('office_entries', 'shop_salesman', 'is_active_salesman') and prosecdef) then
    raise exception '0050 check failed: read-only helpers must run with the caller''s permissions';
  end if;
end $$;
