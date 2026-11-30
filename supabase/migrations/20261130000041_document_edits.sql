-- =============================================================================
-- Editing issued documents (0041)
--
-- Until now an issued invoice was frozen: only its payment terms could change
-- (0016), and every other correction went through cancellation or a return.
-- Decided 30-Nov-2026: a Manager or Super Admin may correct documents in place.
--
--   1. change_invoice_date        invoice date; the due date follows.
--   2. edit_invoice               items, quantities, prices, discounts. Same
--                                 number, totals and GST recalculated.
--                                 Already dispatched: the stock difference
--                                 moves in or out of the dispatch warehouse.
--                                 Money already paid beyond the new total goes
--                                 to the shop's other bills, then shop credit.
--   3. change_payment_date        a shop payment's date; it stays applied to
--                                 the same bills.
--   4. change_purchase_dates      a received purchase's supplier bill date
--                                 (due date follows) and received date.
--   5. change_supplier_payment_date
--
-- Rules shared by all five: Manager / Super Admin only, a reason is required,
-- no future dates, and a document number that carries the financial year
-- (invoice, receipt, supplier payment) keeps its year, so the new date must
-- stay in it. Every change writes one audit_log row (table_name invoice_date,
-- invoice_edit, payment_date, purchase_dates, supplier_payment_date) with the
-- old values, the new values and the reason; the row triggers also log the
-- underlying table changes as before.
--
-- The tables keep their guards. The invoice guard frees the extra columns only
-- inside these functions (transaction-local settings, the same way 0016 frees
-- the payment terms), and invoice lines are only changed by edit_invoice.
--
-- Invoice edit limits: the shop is not changed; an opening balance has no items;
-- a line with a return cannot be removed, cannot go below the returned
-- quantity and keeps its price and discount (the credit note was made from
-- them); the new total cannot be less than the returns already made.
--
-- Rollback: supabase/rollback/20261130000041_to_0040_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Guards
-- -----------------------------------------------------------------------------
create or replace function public.guard_invoice_update()
returns trigger
language plpgsql
set search_path = public
as $function$
declare v_free text[] := array['status','cancelled_at','cancelled_by','cancel_reason'];
begin
  -- change_invoice_terms() may also move the credit period and due date.
  if current_setting('apex.invoice_terms_change', true) = 'on' then
    v_free := v_free || array['credit_days','due_date'];
  end if;
  -- change_invoice_date() moves the invoice date and the due date with it.
  if current_setting('apex.invoice_date_change', true) = 'on' then
    v_free := v_free || array['invoice_date','due_date'];
  end if;
  -- edit_invoice() recalculates the totals from the edited lines.
  if current_setting('apex.invoice_edit', true) = 'on' then
    v_free := v_free || array['subtotal','discount_total','taxable_total','cgst_total','sgst_total','igst_total','round_off','grand_total'];
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception 'Issued invoices cannot be edited; use cancellation or a credit note' using errcode = 'P0001';
  end if;
  if old.status = 'cancelled' then
    raise exception 'Invoice % is already cancelled', old.invoice_no using errcode = 'P0001';
  end if;
  return new;
end $function$;

-- Invoice lines stay append-only except inside edit_invoice().
create or replace function public.guard_invoice_lines()
returns trigger
language plpgsql
set search_path = public
as $function$
begin
  if current_setting('apex.invoice_edit', true) = 'on' then
    return coalesce(new, old);
  end if;
  raise exception '% rows are append-only; % is not allowed', tg_table_name, lower(tg_op)
    using errcode = 'P0001';
end $function$;
revoke all on function public.guard_invoice_lines() from public, anon, authenticated;

drop trigger if exists invoice_lines_frozen on public.invoice_lines;
create trigger invoice_lines_frozen before update or delete on public.invoice_lines
  for each row execute function public.guard_invoice_lines();

-- -----------------------------------------------------------------------------
-- 2. Invoice date
-- -----------------------------------------------------------------------------
create or replace function public.change_invoice_date(p_invoice_id uuid, p_date date, p_reason text)
returns date
language plpgsql security definer set search_path = public as $function$
declare
  v_inv   public.invoices%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_cn    date;
begin
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Manager or Super Admin can change an invoice date' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter the reason' using errcode = 'P0001'; end if;
  if p_date is null then raise exception 'Choose the new date' using errcode = 'P0001'; end if;
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found or v_inv.status <> 'issued' then raise exception 'Invoice not found or cancelled' using errcode = 'P0001'; end if;
  if not public.can_access_brand(v_inv.brand_id) then raise exception 'You do not have access to this brand' using errcode = '42501'; end if;
  if p_date > v_today then raise exception 'The invoice date cannot be in the future' using errcode = 'P0001'; end if;
  if p_date = v_inv.invoice_date then raise exception 'That is already the invoice date' using errcode = 'P0001'; end if;
  if public.fy_label(p_date) <> v_inv.fy then
    raise exception 'The date must stay in financial year %, because the year is part of invoice number %', v_inv.fy, v_inv.invoice_no
      using errcode = 'P0001';
  end if;
  select min(note_date) into v_cn from public.credit_notes where invoice_id = p_invoice_id and status = 'issued';
  if v_cn is not null and p_date > v_cn then
    raise exception 'A return on this invoice is dated %; the invoice date cannot be after it', to_char(v_cn, 'DD Mon YYYY')
      using errcode = 'P0001';
  end if;

  perform set_config('apex.invoice_date_change', 'on', true);
  update public.invoices set invoice_date = p_date, due_date = p_date + credit_days where id = p_invoice_id;
  perform set_config('apex.invoice_date_change', 'off', true);

  insert into public.audit_log (table_name, record_id, action, old_data, new_data, changed_by, brand_id)
  values ('invoice_date', p_invoice_id::text, 'UPDATE',
          jsonb_build_object('invoice_date', v_inv.invoice_date, 'due_date', v_inv.due_date),
          jsonb_build_object('invoice_date', p_date, 'due_date', p_date + v_inv.credit_days, 'reason', trim(p_reason)),
          auth.uid(), v_inv.brand_id);
  return p_date + v_inv.credit_days;
end $function$;
revoke all on function public.change_invoice_date(uuid, date, text) from public, anon;
grant execute on function public.change_invoice_date(uuid, date, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Invoice items
-- -----------------------------------------------------------------------------
-- p_lines: one object per line, in the order they should appear:
--   existing line: {"invoice_line_id": …, "qty": …, "unit_price": …, "discount_pct": …}
--   new line:      {"product_id": …, "qty": …, "unit_price": …, "discount_pct": …}
-- A line of the invoice that is not listed is removed. unit_price / discount_pct
-- left out keep the line's own (new line: the product's price, no discount).
create or replace function public.edit_invoice(p_invoice_id uuid, p_lines jsonb, p_reason text, p_override_stock boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $function$
declare
  v_inv     public.invoices%rowtype;
  v_dsp     public.dispatches%rowtype;
  v_l       jsonb;
  v_x       jsonb;
  v_il      public.invoice_lines%rowtype;
  v_prod    public.products%rowtype;
  v_id      uuid;
  v_pid     uuid;
  v_name    text;
  v_qty     numeric;
  v_price   numeric;
  v_disc    numeric;
  v_mode    public.price_tax_mode;
  v_rate    numeric;
  v_c       record;
  v_gross   numeric; v_dam numeric; v_txb numeric; v_cg numeric; v_sg numeric; v_ig numeric; v_tot numeric;
  v_new     jsonb := '[]'::jsonb;
  v_seen    uuid[] := '{}';
  v_no      integer := 0;
  v_ret     numeric;
  v_changed boolean := false;
  t_sub numeric := 0; t_dsc numeric := 0; t_txb numeric := 0; t_cg numeric := 0; t_sg numeric := 0; t_ig numeric := 0;
  v_grand   numeric;
  v_cn_tot  numeric;
  v_old     jsonb;
  v_mv      record;
  v_short   text;
  v_stock   jsonb := '[]'::jsonb;
  v_unpaid0 numeric;
  v_credit0 numeric;
begin
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Manager or Super Admin can edit an invoice' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter the reason' using errcode = 'P0001'; end if;
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found or v_inv.status <> 'issued' then raise exception 'Invoice not found or cancelled' using errcode = 'P0001'; end if;
  if not public.can_access_brand(v_inv.brand_id) then raise exception 'You do not have access to this brand' using errcode = '42501'; end if;
  if v_inv.is_opening then
    raise exception 'An opening balance has no items to edit; you can change its date' using errcode = 'P0001';
  end if;
  perform 1 from public.retailers where id = v_inv.retailer_id for update;   -- serialise money moves per shop
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'An invoice needs at least one product' using errcode = 'P0001';
  end if;

  select * into v_dsp from public.dispatches where invoice_id = p_invoice_id and status in ('dispatched', 'delivered');
  v_old := jsonb_build_object('grand_total', v_inv.grand_total,
             'lines', (select jsonb_agg(jsonb_build_object('id', l.id, 'line_no', l.line_no, 'product_id', l.product_id,
                         'product_name', l.product_name, 'qty', l.qty, 'unit_price', l.unit_price, 'discount_pct', l.discount_pct,
                         'line_total', l.line_total) order by l.line_no)
                         from public.invoice_lines l where l.invoice_id = p_invoice_id));
  v_unpaid0 := public.invoice_open_amount(p_invoice_id);
  v_credit0 := public.shop_credit(v_inv.retailer_id);

  -- 1. work out every line ------------------------------------------------------
  for v_l in select * from jsonb_array_elements(p_lines) loop
    v_no := v_no + 1;
    v_id := nullif(v_l ->> 'invoice_line_id', '')::uuid;
    v_qty := nullif(v_l ->> 'qty', '')::numeric;
    if v_id is not null then
      select * into v_il from public.invoice_lines where id = v_id and invoice_id = p_invoice_id;
      if not found then raise exception 'Line does not belong to this invoice' using errcode = 'P0001'; end if;
      if v_id = any (v_seen) then raise exception '% is listed twice', v_il.product_name using errcode = 'P0001'; end if;
      v_seen := v_seen || v_id;
      if nullif(v_l ->> 'product_id', '') is not null and (v_l ->> 'product_id')::uuid <> v_il.product_id then
        raise exception 'To change the product on %, remove that line and add the new product', v_il.product_name using errcode = 'P0001';
      end if;
      v_pid := v_il.product_id; v_name := v_il.product_name;
      v_price := coalesce(nullif(v_l ->> 'unit_price', '')::numeric, v_il.unit_price);
      v_disc := coalesce(nullif(v_l ->> 'discount_pct', '')::numeric, v_il.discount_pct);
      v_mode := v_il.price_mode; v_rate := v_il.gst_rate;
      select coalesce(sum(cl.qty), 0) into v_ret
        from public.credit_note_lines cl join public.credit_notes c on c.id = cl.credit_note_id
       where cl.invoice_line_id = v_id and c.status = 'issued';
      if v_ret > 0 then
        if v_qty is not null and v_qty < v_ret then
          raise exception '% of % already came back on a return; the quantity cannot go below that', trim_scale(v_ret), v_name using errcode = 'P0001';
        end if;
        if v_price <> v_il.unit_price or v_disc <> v_il.discount_pct then
          raise exception '% has a return, so its price and discount cannot change', v_name using errcode = 'P0001';
        end if;
      end if;
    else
      select * into v_prod from public.products where id = nullif(v_l ->> 'product_id', '')::uuid;
      if not found or not v_prod.is_active then
        raise exception 'Product on line % is not available', v_no using errcode = 'P0001';
      end if;
      if v_prod.brand_id is distinct from v_inv.brand_id then
        raise exception '% belongs to another brand; one invoice is for one brand', v_prod.name using errcode = 'P0001';
      end if;
      v_pid := v_prod.id; v_name := v_prod.name;
      v_price := coalesce(nullif(v_l ->> 'unit_price', '')::numeric, v_prod.retailer_price);
      v_disc := coalesce(nullif(v_l ->> 'discount_pct', '')::numeric, 0);
      v_mode := v_prod.retailer_price_mode; v_rate := v_prod.gst_rate;
    end if;
    if v_qty is null or v_qty <= 0 then
      raise exception 'Quantity for % must be more than zero', v_name using errcode = 'P0001';
    end if;
    if v_price < 0 then raise exception 'Price of % cannot be negative', v_name using errcode = 'P0001'; end if;
    if v_disc < 0 or v_disc > 100 then raise exception 'Discount on % must be 0–100%%', v_name using errcode = 'P0001'; end if;

    if v_id is not null and v_qty = v_il.qty and v_price = v_il.unit_price and v_disc = v_il.discount_pct then
      -- unchanged line: keep the stored figures exactly (older and carried-over
      -- invoices may have been worked out differently)
      v_dam := v_il.discount_amount; v_txb := v_il.taxable_value;
      v_cg := v_il.cgst; v_sg := v_il.sgst; v_ig := v_il.igst; v_tot := v_il.line_total;
      v_gross := v_txb + v_dam;
      if v_il.line_no <> v_no then v_changed := true; end if;
    else
      select * into v_c from public.calc_line(v_qty, v_price, v_mode, v_disc, v_rate);
      v_gross := v_c.gross; v_dam := v_c.discount; v_txb := v_c.taxable;
      v_cg := case when v_inv.is_igst then 0 else round(v_c.tax / 2, 2) end;
      v_sg := case when v_inv.is_igst then 0 else v_c.tax - round(v_c.tax / 2, 2) end;
      v_ig := case when v_inv.is_igst then v_c.tax else 0 end;
      v_tot := v_c.taxable + v_c.tax;
      v_changed := true;
    end if;

    v_new := v_new || jsonb_build_object('id', v_id, 'line_no', v_no, 'product_id', v_pid, 'product_name', v_name,
               'qty', v_qty, 'unit_price', v_price, 'price_mode', v_mode, 'discount_pct', v_disc, 'discount_amount', v_dam,
               'gst_rate', v_rate, 'taxable_value', v_txb, 'cgst', v_cg, 'sgst', v_sg, 'igst', v_ig, 'line_total', v_tot);
    t_sub := t_sub + v_gross; t_dsc := t_dsc + v_dam; t_txb := t_txb + v_txb;
    t_cg := t_cg + v_cg; t_sg := t_sg + v_sg; t_ig := t_ig + v_ig;
  end loop;

  -- lines left out are removed, unless something on them came back
  select l.product_name into v_name
    from public.invoice_lines l
   where l.invoice_id = p_invoice_id and l.id <> all (v_seen)
     and exists (select 1 from public.credit_note_lines cl join public.credit_notes c on c.id = cl.credit_note_id
                  where cl.invoice_line_id = l.id and c.status = 'issued')
   limit 1;
  if v_name is not null then
    raise exception '% has a return and cannot be removed from the invoice', v_name using errcode = 'P0001';
  end if;
  if exists (select 1 from public.invoice_lines where invoice_id = p_invoice_id and id <> all (v_seen)) then
    v_changed := true;
  end if;
  if not v_changed then raise exception 'Nothing has changed' using errcode = 'P0001'; end if;

  v_grand := round(t_txb + t_cg + t_sg + t_ig, 0);
  select coalesce(sum(grand_total), 0) into v_cn_tot from public.credit_notes where invoice_id = p_invoice_id and status = 'issued';
  if v_grand < v_cn_tot then
    raise exception 'The new total ₹% is less than the returns already made on this invoice (₹%)', trim_scale(v_grand), trim_scale(v_cn_tot)
      using errcode = 'P0001';
  end if;

  -- 2. stock ----------------------------------------------------------------------
  -- Not dispatched yet: the invoice only reserves stock, so check there is enough
  -- for any increase. Dispatched: move the difference in or out of the warehouse
  -- the goods left from (the stock guard refuses to go below zero).
  perform 1 from public.products
   where id in (select product_id from public.invoice_lines where invoice_id = p_invoice_id
                union select (x ->> 'product_id')::uuid from jsonb_array_elements(v_new) x)
   order by id for update;
  for v_mv in
    with o as (select product_id, sum(qty) as q from public.invoice_lines where invoice_id = p_invoice_id group by product_id),
         n as (select (x ->> 'product_id')::uuid as product_id, sum((x ->> 'qty')::numeric) as q
                 from jsonb_array_elements(v_new) x group by 1)
    select coalesce(n.product_id, o.product_id) as product_id, coalesce(n.q, 0) - coalesce(o.q, 0) as delta,
           p.name
      from o full join n on n.product_id = o.product_id
      join public.products p on p.id = coalesce(n.product_id, o.product_id)
     where coalesce(n.q, 0) <> coalesce(o.q, 0)
     order by 1
  loop
    if v_dsp.id is null then
      if v_mv.delta > 0 and public.product_available(v_mv.product_id) < v_mv.delta then
        v_short := concat_ws('; ', v_short, format('%s (needed %s more, available %s)', v_mv.name, trim_scale(v_mv.delta),
                                                   trim_scale(public.product_available(v_mv.product_id))));
      end if;
    else
      insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reference_type, reference_id, reason, created_by)
      values (v_mv.product_id, v_dsp.warehouse_id,
              case when v_mv.delta > 0 then 'dispatch'::public.stock_movement_type else 'dispatch_reversal'::public.stock_movement_type end,
              -v_mv.delta, 'dispatch', v_dsp.id, 'Invoice ' || v_inv.invoice_no || ' edited', auth.uid());
      v_stock := v_stock || jsonb_build_object('product_id', v_mv.product_id, 'product_name', v_mv.name, 'qty', -v_mv.delta);
    end if;
  end loop;
  if v_short is not null and not coalesce(p_override_stock, false) then
    raise exception 'Not enough stock: %', v_short using errcode = 'P0001', hint = 'STOCK_SHORT';
  end if;

  -- 3. the invoice ----------------------------------------------------------------
  perform set_config('apex.invoice_edit', 'on', true);
  delete from public.invoice_lines where invoice_id = p_invoice_id and id <> all (v_seen);
  update public.invoice_lines set line_no = -line_no where invoice_id = p_invoice_id;   -- free the numbers
  for v_x in select * from jsonb_array_elements(v_new) loop
    if v_x ->> 'id' is not null then
      update public.invoice_lines
         set line_no = (v_x ->> 'line_no')::integer, qty = (v_x ->> 'qty')::numeric,
             unit_price = (v_x ->> 'unit_price')::numeric, discount_pct = (v_x ->> 'discount_pct')::numeric,
             discount_amount = (v_x ->> 'discount_amount')::numeric, taxable_value = (v_x ->> 'taxable_value')::numeric,
             cgst = (v_x ->> 'cgst')::numeric, sgst = (v_x ->> 'sgst')::numeric, igst = (v_x ->> 'igst')::numeric,
             line_total = (v_x ->> 'line_total')::numeric
       where id = (v_x ->> 'id')::uuid;
    else
      insert into public.invoice_lines (invoice_id, line_no, product_id, product_name, sku, hsn_code, unit_code, qty,
        unit_price, price_mode, discount_pct, discount_amount, taxable_value, gst_rate, cgst, sgst, igst, line_total, unit_cost)
      select p_invoice_id, (v_x ->> 'line_no')::integer, p.id, p.name, p.sku, p.hsn_code, p.unit_code, (v_x ->> 'qty')::numeric,
             (v_x ->> 'unit_price')::numeric, (v_x ->> 'price_mode')::public.price_tax_mode, (v_x ->> 'discount_pct')::numeric,
             (v_x ->> 'discount_amount')::numeric, (v_x ->> 'taxable_value')::numeric, (v_x ->> 'gst_rate')::numeric,
             (v_x ->> 'cgst')::numeric, (v_x ->> 'sgst')::numeric, (v_x ->> 'igst')::numeric, (v_x ->> 'line_total')::numeric,
             round(public.product_avg_cost(p.id), 4)
        from public.products p where p.id = (v_x ->> 'product_id')::uuid;
    end if;
  end loop;
  update public.invoices
     set subtotal = t_sub, discount_total = t_dsc, taxable_total = t_txb,
         cgst_total = t_cg, sgst_total = t_sg, igst_total = t_ig,
         round_off = v_grand - (t_txb + t_cg + t_sg + t_ig), grand_total = v_grand
   where id = p_invoice_id;
  perform set_config('apex.invoice_edit', 'off', true);

  -- the order behind it says the same
  delete from public.order_lines where order_id = v_inv.order_id;
  insert into public.order_lines (order_id, line_no, product_id, qty, unit_price, price_mode, discount_pct,
                                  discount_amount, gst_rate, taxable_value, tax_amount, line_total)
  select v_inv.order_id, l.line_no, l.product_id, l.qty, l.unit_price, l.price_mode, l.discount_pct,
         l.discount_amount, l.gst_rate, l.taxable_value, l.cgst + l.sgst + l.igst, l.line_total
    from public.invoice_lines l where l.invoice_id = p_invoice_id order by l.line_no;
  update public.orders
     set subtotal = t_sub, discount_total = t_dsc, taxable_total = t_txb, tax_total = t_cg + t_sg + t_ig,
         round_off = v_grand - (t_txb + t_cg + t_sg + t_ig), grand_total = v_grand
   where id = v_inv.order_id;

  insert into public.audit_log (table_name, record_id, action, old_data, new_data, changed_by, brand_id)
  values ('invoice_edit', p_invoice_id::text, 'UPDATE', v_old,
          jsonb_build_object('grand_total', v_grand, 'reason', trim(p_reason), 'stock', v_stock,
            'lines', (select jsonb_agg((x - 'price_mode' - 'gst_rate' - 'discount_amount' - 'taxable_value' - 'cgst' - 'sgst' - 'igst'))
                        from jsonb_array_elements(v_new) x)),
          auth.uid(), v_inv.brand_id);

  -- 4. money ----------------------------------------------------------------------
  -- Paid beyond the new total: released to the shop's other unpaid bills, the rest
  -- stays as shop credit. A higher total takes any credit the shop already has.
  perform public.release_excess_credit(p_invoice_id);
  perform public.allocate_unallocated(v_inv.retailer_id);

  return jsonb_build_object('invoice_no', v_inv.invoice_no, 'old_total', v_inv.grand_total, 'new_total', v_grand,
           'unpaid_before', v_unpaid0, 'unpaid', public.invoice_open_amount(p_invoice_id),
           'credit_before', v_credit0, 'credit', public.shop_credit(v_inv.retailer_id), 'stock', v_stock);
end $function$;
revoke all on function public.edit_invoice(uuid, jsonb, text, boolean) from public, anon;
grant execute on function public.edit_invoice(uuid, jsonb, text, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Shop payment date
-- -----------------------------------------------------------------------------
create or replace function public.change_payment_date(p_payment_id uuid, p_date date, p_reason text)
returns date
language plpgsql security definer set search_path = public as $function$
declare
  v_pay   public.payments%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_ref   date;
begin
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Manager or Super Admin can change a payment date' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter the reason' using errcode = 'P0001'; end if;
  if p_date is null then raise exception 'Choose the new date' using errcode = 'P0001'; end if;
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found' using errcode = 'P0001'; end if;
  if v_pay.status = 'cancelled' then raise exception 'This payment is cancelled' using errcode = 'P0001'; end if;
  if p_date > v_today then raise exception 'The payment date cannot be in the future' using errcode = 'P0001'; end if;
  if p_date = v_pay.payment_date then raise exception 'That is already the payment date' using errcode = 'P0001'; end if;
  if public.fy_label(p_date) <> public.fy_label(v_pay.payment_date) then
    raise exception 'The date must stay in financial year %, because the year is part of receipt number %',
      public.fy_label(v_pay.payment_date), v_pay.receipt_no using errcode = 'P0001';
  end if;
  -- money given back out of this payment cannot be older than the payment
  select min(r.refund_date) into v_ref
    from public.payment_allocations a join public.retailer_refunds r on r.id = a.refund_id
   where a.payment_id = p_payment_id and r.status = 'issued';
  if v_ref is not null and p_date > v_ref then
    raise exception 'Money from this payment was given back on %; the payment date cannot be after it', to_char(v_ref, 'DD Mon YYYY')
      using errcode = 'P0001';
  end if;

  update public.payments set payment_date = p_date where id = p_payment_id;
  insert into public.audit_log (table_name, record_id, action, old_data, new_data, changed_by)
  values ('payment_date', p_payment_id::text, 'UPDATE',
          jsonb_build_object('payment_date', v_pay.payment_date),
          jsonb_build_object('payment_date', p_date, 'reason', trim(p_reason)), auth.uid());
  return p_date;
end $function$;
revoke all on function public.change_payment_date(uuid, date, text) from public, anon;
grant execute on function public.change_payment_date(uuid, date, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Purchase bill dates
-- -----------------------------------------------------------------------------
create or replace function public.change_purchase_dates(p_purchase_id uuid, p_bill_date date, p_received_date date, p_reason text)
returns date
language plpgsql security definer set search_path = public as $function$
declare
  v_po    public.purchases%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_recv  date;
begin
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Manager or Super Admin can change purchase dates' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter the reason' using errcode = 'P0001'; end if;
  if p_bill_date is null then raise exception 'Choose the bill date' using errcode = 'P0001'; end if;
  select * into v_po from public.purchases where id = p_purchase_id for update;
  if not found then raise exception 'Purchase not found' using errcode = 'P0001'; end if;
  if not public.can_access_brand(v_po.brand_id) then raise exception 'You do not have access to this brand' using errcode = '42501'; end if;
  if v_po.status <> 'received' then
    raise exception 'Only a received bill has dates to change; an open purchase order is edited directly' using errcode = 'P0001';
  end if;
  v_recv := coalesce(p_received_date, v_po.received_date);
  if p_bill_date > v_today or v_recv > v_today then
    raise exception 'Dates cannot be in the future' using errcode = 'P0001';
  end if;
  if p_bill_date = v_po.supplier_bill_date and v_recv = v_po.received_date then
    raise exception 'Nothing has changed' using errcode = 'P0001';
  end if;

  update public.purchases
     set supplier_bill_date = p_bill_date, received_date = v_recv, due_date = p_bill_date + credit_days
   where id = p_purchase_id;
  insert into public.audit_log (table_name, record_id, action, old_data, new_data, changed_by, brand_id)
  values ('purchase_dates', p_purchase_id::text, 'UPDATE',
          jsonb_build_object('supplier_bill_date', v_po.supplier_bill_date, 'received_date', v_po.received_date, 'due_date', v_po.due_date),
          jsonb_build_object('supplier_bill_date', p_bill_date, 'received_date', v_recv, 'due_date', p_bill_date + v_po.credit_days,
                             'reason', trim(p_reason)),
          auth.uid(), v_po.brand_id);
  return p_bill_date + v_po.credit_days;
end $function$;
revoke all on function public.change_purchase_dates(uuid, date, date, text) from public, anon;
grant execute on function public.change_purchase_dates(uuid, date, date, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Supplier payment date
-- -----------------------------------------------------------------------------
create or replace function public.change_supplier_payment_date(p_supplier_payment_id uuid, p_date date, p_reason text)
returns date
language plpgsql security definer set search_path = public as $function$
declare
  v_pay   public.supplier_payments%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Manager or Super Admin can change a payment date' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter the reason' using errcode = 'P0001'; end if;
  if p_date is null then raise exception 'Choose the new date' using errcode = 'P0001'; end if;
  select * into v_pay from public.supplier_payments where id = p_supplier_payment_id for update;
  if not found then raise exception 'Payment not found' using errcode = 'P0001'; end if;
  if v_pay.status <> 'paid' then raise exception 'This payment is cancelled' using errcode = 'P0001'; end if;
  if p_date > v_today then raise exception 'The payment date cannot be in the future' using errcode = 'P0001'; end if;
  if p_date = v_pay.payment_date then raise exception 'That is already the payment date' using errcode = 'P0001'; end if;
  if public.fy_label(p_date) <> public.fy_label(v_pay.payment_date) then
    raise exception 'The date must stay in financial year %, because the year is part of payment number %',
      public.fy_label(v_pay.payment_date), v_pay.payment_no using errcode = 'P0001';
  end if;

  update public.supplier_payments set payment_date = p_date where id = p_supplier_payment_id;
  insert into public.audit_log (table_name, record_id, action, old_data, new_data, changed_by)
  values ('supplier_payment_date', p_supplier_payment_id::text, 'UPDATE',
          jsonb_build_object('payment_date', v_pay.payment_date),
          jsonb_build_object('payment_date', p_date, 'reason', trim(p_reason)), auth.uid());
  return p_date;
end $function$;
revoke all on function public.change_supplier_payment_date(uuid, date, text) from public, anon;
grant execute on function public.change_supplier_payment_date(uuid, date, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Owner-rights functions run as app_definer (tenant fence, no RLS bypass)
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.change_invoice_date(uuid, date, text) owner to app_definer;
alter function public.edit_invoice(uuid, jsonb, text, boolean) owner to app_definer;
alter function public.change_payment_date(uuid, date, text) owner to app_definer;
alter function public.change_purchase_dates(uuid, date, date, text) owner to app_definer;
alter function public.change_supplier_payment_date(uuid, date, text) owner to app_definer;
revoke create on schema public from app_definer;
