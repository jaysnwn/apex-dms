-- =============================================================================
-- ROLLBACK of 0050 back to 0049. Run as ONE transaction.
-- Orders and payments keep the salesman they were given (valid data under
-- 0049); only choosing and moving the salesman goes away. Office entries then
-- again take the shop's own salesman (orders) and the office person (payments).
-- =============================================================================
drop function public.office_entries(date, date);
drop function public.set_sales_salesman(text, uuid, uuid, text);
drop function public.save_quotation(uuid, uuid, integer, text, jsonb, uuid, uuid, boolean);
drop function public.record_payment(uuid, numeric, public.payment_method, date, text, date, text, text, jsonb, uuid, uuid, uuid, boolean);
drop function public.shop_salesman(uuid);
drop function public.is_active_salesman(uuid);

CREATE OR REPLACE FUNCTION public.save_quotation(p_order_id uuid, p_retailer_id uuid, p_credit_days integer, p_notes text, p_lines jsonb, p_client_uuid uuid DEFAULT NULL::uuid)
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
  select salesman_max_discount, billing_max_discount into v_max, v_bmax from public.company_settings where id = 1;

  if p_order_id is null and p_client_uuid is not null then
    select id into v_id from public.orders where client_uuid = p_client_uuid;
    if v_id is not null then return v_id; end if;   -- double submit / offline replay
  end if;

  if p_order_id is null then
    insert into public.orders (order_no, retailer_id, credit_days, notes, salesman_id, client_uuid, created_by)
    values (public.next_document_number('ORD'), p_retailer_id, p_credit_days, nullif(trim(p_notes), ''),
            case when v_role = 'salesman' then auth.uid()
                 else (select salesman_id from public.retailers where id = p_retailer_id) end,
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
       set retailer_id = p_retailer_id, credit_days = p_credit_days, notes = nullif(trim(p_notes), '')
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
end $function$

;

CREATE OR REPLACE FUNCTION public.record_payment(p_retailer_id uuid, p_amount numeric, p_method payment_method, p_payment_date date DEFAULT NULL::date, p_reference text DEFAULT NULL::text, p_cheque_date date DEFAULT NULL::date, p_bank text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_allocations jsonb DEFAULT NULL::jsonb, p_visit_id uuid DEFAULT NULL::uuid, p_client_uuid uuid DEFAULT NULL::uuid)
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
begin
  if not (public.has_role('super_admin', 'manager', 'billing')
          or (public.has_role('salesman') and public.can_see_retailer(p_retailer_id))) then
    raise exception 'Not allowed to record payments for this retailer' using errcode = '42501';
  end if;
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
          auth.uid(), p_visit_id, nullif(trim(p_notes), ''), p_client_uuid, auth.uid())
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
end $function$

;

revoke all on function public.save_quotation(uuid, uuid, integer, text, jsonb, uuid) from public, anon;
revoke all on function public.record_payment(uuid, numeric, public.payment_method, date, text, date, text, text, jsonb, uuid, uuid) from public, anon;
grant execute on function public.save_quotation(uuid, uuid, integer, text, jsonb, uuid) to authenticated;
grant execute on function public.record_payment(uuid, numeric, public.payment_method, date, text, date, text, text, jsonb, uuid, uuid) to authenticated;

grant create on schema public to app_definer;
alter function public.save_quotation(uuid, uuid, integer, text, jsonb, uuid) owner to app_definer;
alter function public.record_payment(uuid, numeric, public.payment_method, date, text, date, text, text, jsonb, uuid, uuid) owner to app_definer;
revoke create on schema public from app_definer;
