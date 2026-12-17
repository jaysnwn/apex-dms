-- =============================================================================
-- Free items can come back; saving at the same moment never clashes (0062)
--
-- Asked by Jay 17 Dec 2026 ("fix every error"), after the live check of 0061.
--
--   1. An item billed at ₹0 (a gift or scheme item) could not be returned on its
--      own: "Return amount must be more than zero". Now its credit note is made
--      for ₹0: the goods come back (good → stock, damaged → Damaged goods), the
--      shop's money does not change. Every other check stays.
--   2. Two people working on the same shop at the same moment (an invoice edit, a
--      return, a write-off, a re-allocation or a new invoice, against a payment)
--      could be refused with "deadlock detected", because some took the invoice
--      first and the shop second, and others the other way round. All of them now
--      take the shop first. Nothing else in these functions changed.
--
-- Rollback: supabase/rollback/20261217000062_to_0061_down.sql
-- =============================================================================

alter table public.credit_notes drop constraint credit_notes_grand_total_check;
alter table public.credit_notes add constraint credit_notes_grand_total_check check (grand_total >= 0);

-- -----------------------------------------------------------------------------
-- One credit note: free items may come back; shop locked first
-- -----------------------------------------------------------------------------
create or replace function public.create_credit_note(p_invoice_id uuid, p_reason text, p_restock boolean, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_inv   public.invoices%rowtype;
  v_cn    uuid;
  v_l     jsonb;
  v_il    public.invoice_lines%rowtype;
  v_qty   numeric;
  v_done  numeric;
  v_r     numeric;
  v_wh    uuid;
  v_back  uuid;
  v_to    uuid;
  v_cond  text;
  v_prob  text;
  v_good  boolean := false;
  v_date  date := (now() at time zone 'Asia/Kolkata')::date;
  t_tx numeric := 0; t_c numeric := 0; t_s numeric := 0; t_g numeric := 0;
  v_tx numeric; v_c numeric; v_s numeric; v_g numeric;
  v_sum   numeric;
  v_prev  numeric;
  v_grand numeric;
begin
  if not public.has_role('super_admin', 'manager', 'billing') then
    raise exception 'Only office staff can record returns' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter a reason' using errcode = 'P0001'; end if;
  -- the shop first, then its invoice: the same order everywhere (0062)
  perform 1 from public.retailers where id = (select retailer_id from public.invoices where id = p_invoice_id) for update;
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found or v_inv.status <> 'issued' then raise exception 'Invoice not found or cancelled' using errcode = 'P0001'; end if;
  if coalesce(jsonb_array_length(p_lines), 0) = 0 then raise exception 'Choose at least one line' using errcode = 'P0001'; end if;
  select warehouse_id into v_wh from public.dispatches where invoice_id = p_invoice_id and status in ('dispatched', 'delivered');
  -- Good items go back where they left from; if that warehouse is closed now, to
  -- an open one goods are sold from (same site first, then the oldest).
  select w.id into v_back from public.warehouses w, public.warehouses o
   where o.id = v_wh and (w.id = v_wh or (w.is_active and w.purpose is null and (w.brand_id is null or w.brand_id = v_inv.brand_id)))
   order by (w.id = v_wh and w.is_active) desc, (w.is_active) desc, (w.site is not distinct from o.site) desc, w.created_at, w.id limit 1;

  insert into public.credit_notes (credit_note_no, fy, invoice_id, retailer_id, note_date, reason, restock,
                                   taxable_total, grand_total, created_by)
  values (public.brand_document_number(v_inv.brand_id, 'CN', v_date), public.fy_label(v_date), p_invoice_id, v_inv.retailer_id, v_date,
          trim(p_reason), coalesce(p_restock, false) and v_wh is not null, 0, 0.01, auth.uid())
  returning id into v_cn;

  for v_l in select * from jsonb_array_elements(p_lines) loop
    v_qty := (v_l ->> 'qty')::numeric;
    continue when v_qty is null or v_qty <= 0;
    -- 0061: the condition the item came back in. Without one: the old way (p_restock).
    v_cond := nullif(trim(v_l ->> 'condition'), '');
    v_prob := left(nullif(trim(v_l ->> 'problem'), ''), 200);
    if v_cond is not null then
      if v_cond not in ('good', 'damaged', 'defective') then
        raise exception 'Choose the condition of each item' using errcode = 'P0001';
      end if;
      if v_cond = 'defective' and v_prob is null then
        raise exception 'Write what is wrong with the item' using errcode = 'P0001';
      end if;
      if v_wh is null then
        raise exception 'These goods have not been dispatched yet, so nothing can come back' using errcode = 'P0001', hint = 'NOT_DISPATCHED';
      end if;
    end if;
    select * into v_il from public.invoice_lines where id = (v_l ->> 'invoice_line_id')::uuid and invoice_id = p_invoice_id;
    if not found then raise exception 'Line does not belong to this invoice' using errcode = 'P0001'; end if;
    select coalesce(sum(cl.qty), 0) into v_done
      from public.credit_note_lines cl join public.credit_notes c on c.id = cl.credit_note_id
     where cl.invoice_line_id = v_il.id and c.status = 'issued';   -- lines already on this note included
    if v_qty > v_il.qty - v_done then
      raise exception 'Only % of % can still be returned', trim_scale(v_il.qty - v_done), v_il.product_name using errcode = 'P0001';
    end if;
    v_r := v_qty / v_il.qty;
    v_tx := round(v_il.taxable_value * v_r, 2);
    v_c := round(v_il.cgst * v_r, 2); v_s := round(v_il.sgst * v_r, 2); v_g := round(v_il.igst * v_r, 2);
    insert into public.credit_note_lines (credit_note_id, invoice_line_id, qty, taxable_value, cgst, sgst, igst, line_total, item_condition, problem)
    values (v_cn, v_il.id, v_qty, v_tx, v_c, v_s, v_g, v_tx + v_c + v_s + v_g, v_cond, case when v_cond <> 'good' then v_prob end);
    t_tx := t_tx + v_tx; t_c := t_c + v_c; t_s := t_s + v_s; t_g := t_g + v_g;
    -- Good items go back into stock; damaged ones and ones with a problem to the
    -- Damaged goods warehouse, which is never sold from.
    v_to := case
              when v_cond is null then case when coalesce(p_restock, false) then v_wh end
              when v_cond = 'good' then v_back
              else public.damaged_goods_warehouse(v_wh, v_il.product_id)
            end;
    if v_to is not null then
      insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reference_type, reference_id, reason, created_by)
      values (v_il.product_id, v_to, 'credit_note_return', v_qty, 'credit_note', v_cn,
              case when coalesce(v_cond, 'good') = 'good' then 'Returned on credit note'
                   else concat_ws(': ', case v_cond when 'damaged' then 'Returned damaged' else 'Returned with a problem' end, v_prob) end,
              auth.uid());
      v_good := v_good or v_cond is null or v_cond = 'good';
    end if;
  end loop;

  v_sum := t_tx + t_c + t_s + t_g;
  if not exists (select 1 from public.credit_note_lines where credit_note_id = v_cn) then
    raise exception 'Choose at least one line' using errcode = 'P0001';
  end if;

  -- Whole rupees, like the invoice. The return that brings the last unit back
  -- takes exactly what is left of the invoice.
  select coalesce(sum(grand_total), 0) into v_prev
    from public.credit_notes where invoice_id = p_invoice_id and status = 'issued' and id <> v_cn;
  if not exists (
       select 1 from public.invoice_lines il
        where il.invoice_id = p_invoice_id
          and il.qty > coalesce((select sum(cl.qty) from public.credit_note_lines cl join public.credit_notes c on c.id = cl.credit_note_id
                                  where cl.invoice_line_id = il.id and c.status = 'issued'), 0)) then
    v_grand := v_inv.grand_total - v_prev;
  else
    v_grand := case when round(v_sum) > 0 then round(v_sum) else v_sum end;
    v_grand := least(v_grand, v_inv.grand_total - v_prev);
  end if;
  -- 0062: only free (₹0) items came back: the goods are returned, there is no money to give
  if v_sum = 0 then v_grand := greatest(v_grand, 0); end if;
  if v_grand < 0 or (v_grand = 0 and v_sum > 0) then raise exception 'Nothing is left to return on this invoice' using errcode = 'P0001'; end if;

  update public.credit_notes
     set taxable_total = t_tx, cgst_total = t_c, sgst_total = t_s, igst_total = t_g,
         round_off = v_grand - v_sum, grand_total = v_grand, restock = v_good
   where id = v_cn;

  -- Money already applied beyond what the invoice now owes goes to the shop's
  -- other unpaid bills; what is left stays as shop credit for the next bill.
  perform public.release_excess_credit(p_invoice_id);
  perform public.allocate_unallocated(v_inv.retailer_id);
  return v_cn;
end $$;

-- -----------------------------------------------------------------------------
-- Edit an invoice: shop locked first
-- -----------------------------------------------------------------------------
create or replace function public.edit_invoice(p_invoice_id uuid, p_lines jsonb, p_reason text, p_override_stock boolean DEFAULT false)
returns jsonb language plpgsql security definer set search_path = public as $$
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
  -- the shop first, then its invoice: the same order everywhere (0062)
  perform 1 from public.retailers where id = (select retailer_id from public.invoices where id = p_invoice_id) for update;
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found or v_inv.status <> 'issued' then raise exception 'Invoice not found or cancelled' using errcode = 'P0001'; end if;
  if not public.can_access_brand(v_inv.brand_id) then raise exception 'You do not have access to this brand' using errcode = '42501'; end if;
  if v_inv.is_opening then
    raise exception 'An opening balance has no items to edit; you can change its date' using errcode = 'P0001';
  end if;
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
end $$;

-- -----------------------------------------------------------------------------
-- Write off: shop locked first
-- -----------------------------------------------------------------------------
create or replace function public.write_off_invoice(p_invoice_id uuid, p_amount numeric, p_reason text, p_note text DEFAULT NULL::text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_inv   public.invoices%rowtype;
  v_amt   numeric := round(p_amount, 2);
  v_open  numeric;
  v_date  date := (now() at time zone 'Asia/Kolkata')::date;
  v_id    uuid;
begin
  if not public.has_role('super_admin') then
    raise exception 'Only a Super Admin can write off an amount' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('rounding', 'gift', 'bad_debt', 'other') then
    raise exception 'Pick a reason' using errcode = 'P0001';
  end if;
  if p_reason = 'other' and coalesce(trim(p_note), '') = '' then
    raise exception 'Write a note for "Other"' using errcode = 'P0001';
  end if;
  -- the shop first, then its invoice: the same order everywhere (0062)
  perform 1 from public.retailers where id = (select retailer_id from public.invoices where id = p_invoice_id) for update;
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'Invoice not found' using errcode = 'P0002'; end if;
  if v_inv.status <> 'issued' then raise exception 'This invoice is cancelled' using errcode = 'P0001'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'Amount must be more than zero' using errcode = 'P0001'; end if;
  v_open := public.invoice_open_amount(p_invoice_id);
  if v_open <= 0 then raise exception 'Nothing is left to pay on this invoice' using errcode = 'P0001'; end if;
  if v_amt > v_open then
    raise exception 'Only ₹% is left to pay on this invoice', trim_scale(v_open) using errcode = 'P0001', hint = 'TOO_MUCH';
  end if;

  insert into public.invoice_write_offs (write_off_no, invoice_id, retailer_id, write_off_date, amount, reason, note, created_by)
  values (public.next_document_number('WO', v_date), p_invoice_id, v_inv.retailer_id, v_date, v_amt, p_reason,
          nullif(trim(p_note), ''), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- -----------------------------------------------------------------------------
-- Re-allocate a payment: shop locked first
-- -----------------------------------------------------------------------------
create or replace function public.reallocate_payment(p_payment_id uuid, p_allocations jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_pay public.payments%rowtype; v_a jsonb; v_amt numeric; v_open numeric; v_sum numeric := 0; v_refunded numeric;
begin
  if not public.has_role('super_admin', 'manager', 'billing') then
    raise exception 'Only office staff can re-allocate payments' using errcode = '42501';
  end if;
  -- the shop first, then its payment: the same order everywhere (0062)
  perform 1 from public.retailers where id = (select retailer_id from public.payments where id = p_payment_id) for update;
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found or v_pay.status not in ('received', 'cheque_pending') then
    raise exception 'Payment not found or not active' using errcode = 'P0001';
  end if;
  -- money given back from this payment is not re-applied
  select coalesce(sum(amount), 0) into v_refunded from public.payment_allocations where payment_id = p_payment_id and refund_id is not null;
  delete from public.payment_allocations where payment_id = p_payment_id and invoice_id is not null;
  if p_allocations is null or jsonb_array_length(p_allocations) = 0 then
    perform public.fifo_allocate(p_payment_id);
    return;
  end if;
  for v_a in select * from jsonb_array_elements(p_allocations) loop
    v_amt := round((v_a ->> 'amount')::numeric, 2);
    continue when v_amt is null or v_amt <= 0;
    if not exists (select 1 from public.invoices where id = (v_a ->> 'invoice_id')::uuid
                    and retailer_id = v_pay.retailer_id and status = 'issued') then
      raise exception 'Invoice does not belong to this retailer' using errcode = 'P0001';
    end if;
    v_open := public.invoice_open_amount((v_a ->> 'invoice_id')::uuid);
    if v_amt > v_open then
      raise exception 'Allocation ₹% is more than the invoice balance ₹%', trim_scale(v_amt), trim_scale(v_open) using errcode = 'P0001';
    end if;
    v_sum := v_sum + v_amt;
    if v_sum + v_refunded > v_pay.amount then raise exception 'Allocations add up to more than the payment' using errcode = 'P0001'; end if;
    insert into public.payment_allocations (payment_id, invoice_id, amount, is_auto, allocated_by)
    values (p_payment_id, (v_a ->> 'invoice_id')::uuid, v_amt, false, auth.uid());
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Order to invoice: shop locked first
-- -----------------------------------------------------------------------------
create or replace function public.confirm_order(p_order_id uuid, p_override_credit boolean DEFAULT false, p_override_stock boolean DEFAULT false, p_invoice_date date DEFAULT NULL::date)
returns uuid language plpgsql security definer set search_path = public as $$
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

  -- 0053: everyone but a salesman may date the invoice (any day up to today); a
  -- salesman's invoice is dated today. The number series and due date follow the date.
  v_date := coalesce(p_invoice_date, v_today);
  if v_date <> v_today then
    if public.has_role('salesman') then
      raise exception 'A salesman''s invoice is dated today' using errcode = '42501';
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

  -- the shop before the products and its other invoices (0062); it also makes the credit limit check exact
  select * into v_ret from public.retailers where id = v_order.retailer_id for update;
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
end $$;

