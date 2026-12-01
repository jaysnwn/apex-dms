-- =============================================================================
-- Delete an invoice permanently (0043)
--
-- Decided 01-Dec-2026: a Super Admin may delete any invoice. In one step:
--   * stock: what left the warehouse on its dispatch and has not come back on
--     a return goes back into the dispatch warehouse (dispatch_reversal,
--     reference_type 'invoice_delete', reference_no = the invoice number).
--     Items returned without restocking (damaged) stay out. Not dispatched:
--     the reservation simply ends with the invoice.
--   * money: payments stay (the money was received); their allocations to this
--     invoice are removed and allocate_unallocated() applies them to the shop's
--     other unpaid bills, oldest first; the rest is shop credit.
--   * removed with it: its returns (credit notes), dispatch, payment promises,
--     share links, lines, and the order (quotation) behind it.
--   * the invoice number is never reused (the series is not rolled back).
-- One audit_log row (table_name 'invoice_delete') keeps the invoice as it was,
-- the reason and what was undone; the Deleted invoices list reads it. The row
-- triggers also log every deleted row as before.
--
-- The tables keep their guards: invoices, credit notes and their lines can be
-- deleted only inside delete_invoice (transaction-local 'apex.invoice_delete').
--
-- Rollback: supabase/rollback/20261201000043_to_0041_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Guards
-- -----------------------------------------------------------------------------
-- Append-only rows (invoices, credit notes and their lines) may be deleted only
-- by delete_invoice(); everything else is refused exactly as prevent_mutation does.
create or replace function public.guard_document_delete()
returns trigger
language plpgsql
set search_path = public
as $function$
begin
  if tg_op = 'DELETE' and current_setting('apex.invoice_delete', true) = 'on' then
    return old;
  end if;
  raise exception '% rows are append-only; % is not allowed', tg_table_name, lower(tg_op)
    using errcode = 'P0001';
end $function$;
revoke all on function public.guard_document_delete() from public, anon, authenticated;

drop trigger if exists invoices_no_delete on public.invoices;
create trigger invoices_no_delete before delete on public.invoices
  for each row execute function public.guard_document_delete();
drop trigger if exists credit_notes_no_delete on public.credit_notes;
create trigger credit_notes_no_delete before delete on public.credit_notes
  for each row execute function public.guard_document_delete();
drop trigger if exists credit_note_lines_frozen on public.credit_note_lines;
create trigger credit_note_lines_frozen before update or delete on public.credit_note_lines
  for each row execute function public.guard_document_delete();

-- Invoice lines: changed by edit_invoice (0041), deleted by delete_invoice.
create or replace function public.guard_invoice_lines()
returns trigger
language plpgsql
set search_path = public
as $function$
begin
  if current_setting('apex.invoice_edit', true) = 'on' then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' and current_setting('apex.invoice_delete', true) = 'on' then
    return old;
  end if;
  raise exception '% rows are append-only; % is not allowed', tg_table_name, lower(tg_op)
    using errcode = 'P0001';
end $function$;

-- -----------------------------------------------------------------------------
-- 2. delete_invoice
-- -----------------------------------------------------------------------------
-- p_invoice_no must repeat the invoice's number: a typed confirmation, checked here too.
create or replace function public.delete_invoice(p_invoice_id uuid, p_invoice_no text, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public as $function$
declare
  v_inv     public.invoices%rowtype;
  v_dsp     public.dispatches%rowtype;
  v_mv      record;
  v_stock   jsonb := '[]'::jsonb;
  v_paid    numeric;
  v_credit0 numeric;
  v_snap    jsonb;
begin
  if not public.has_role('super_admin') then
    raise exception 'Only a Super Admin can delete an invoice' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter the reason' using errcode = 'P0001'; end if;
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'Invoice not found' using errcode = 'P0002'; end if;
  if not public.can_access_brand(v_inv.brand_id) then raise exception 'You do not have access to this brand' using errcode = '42501'; end if;
  if upper(trim(coalesce(p_invoice_no, ''))) <> upper(v_inv.invoice_no) then
    raise exception 'Type the invoice number % to confirm', v_inv.invoice_no using errcode = 'P0001';
  end if;
  perform 1 from public.retailers where id = v_inv.retailer_id for update;   -- serialise money moves per shop

  select coalesce(sum(amount), 0) into v_paid from public.payment_allocations where invoice_id = p_invoice_id;
  v_credit0 := public.shop_credit(v_inv.retailer_id);
  select * into v_dsp from public.dispatches where invoice_id = p_invoice_id;

  -- the invoice as it was, for the Deleted invoices list and the record
  v_snap := jsonb_build_object(
    'invoice_no', v_inv.invoice_no, 'invoice_date', v_inv.invoice_date, 'status', v_inv.status,
    'retailer_id', v_inv.retailer_id, 'shop_name', v_inv.retailer_snapshot ->> 'shop_name',
    'gstin', v_inv.retailer_snapshot ->> 'gstin', 'is_opening', v_inv.is_opening, 'order_id', v_inv.order_id,
    'taxable_total', v_inv.taxable_total, 'cgst_total', v_inv.cgst_total, 'sgst_total', v_inv.sgst_total,
    'igst_total', v_inv.igst_total, 'grand_total', v_inv.grand_total, 'paid', v_paid,
    'dispatch_status', v_dsp.status,
    'lines', (select jsonb_agg(jsonb_build_object('product_id', l.product_id, 'product_name', l.product_name, 'qty', l.qty,
                'unit_price', l.unit_price, 'discount_pct', l.discount_pct, 'line_total', l.line_total) order by l.line_no)
                from public.invoice_lines l where l.invoice_id = p_invoice_id),
    'credit_notes', (select jsonb_agg(jsonb_build_object('credit_note_no', c.credit_note_no, 'note_date', c.note_date,
                       'status', c.status, 'grand_total', c.grand_total) order by c.credit_note_no)
                       from public.credit_notes c where c.invoice_id = p_invoice_id));

  -- 1. stock back: shipped on the dispatch (edits included) minus what came back on returns
  if v_dsp.id is not null and v_dsp.status in ('dispatched', 'delivered') then
    perform 1 from public.products
     where id in (select product_id from public.invoice_lines where invoice_id = p_invoice_id) order by id for update;
    for v_mv in
      with shipped as (
        select product_id, -sum(qty) as q from public.stock_movements
         where reference_type = 'dispatch' and reference_id = v_dsp.id group by product_id),
      came_back as (
        select il.product_id, sum(cl.qty) as q
          from public.credit_note_lines cl
          join public.credit_notes c on c.id = cl.credit_note_id
          join public.invoice_lines il on il.id = cl.invoice_line_id
         where c.invoice_id = p_invoice_id and c.status = 'issued'
         group by il.product_id)
      select s.product_id, p.name, s.q - coalesce(b.q, 0) as qty
        from shipped s join public.products p on p.id = s.product_id
        left join came_back b on b.product_id = s.product_id
       where s.q - coalesce(b.q, 0) > 0
       order by s.product_id
    loop
      insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reference_type, reference_id,
                                          reference_no, reason, created_by)
      values (v_mv.product_id, v_dsp.warehouse_id, 'dispatch_reversal', v_mv.qty, 'invoice_delete', p_invoice_id,
              v_inv.invoice_no, 'Invoice ' || v_inv.invoice_no || ' deleted', auth.uid());
      v_stock := v_stock || jsonb_build_object('product_id', v_mv.product_id, 'product_name', v_mv.name, 'qty', v_mv.qty);
    end loop;
  end if;

  -- 2. remove everything that hangs on it
  perform set_config('apex.invoice_delete', 'on', true);
  delete from public.share_links where path like '%' || p_invoice_id::text || '%'
     or path like any (select '%' || c.id::text || '%' from public.credit_notes c where c.invoice_id = p_invoice_id);
  delete from public.payment_promises where invoice_id = p_invoice_id;
  delete from public.payment_allocations where invoice_id = p_invoice_id;
  delete from public.credit_note_lines where credit_note_id in (select id from public.credit_notes where invoice_id = p_invoice_id);
  delete from public.credit_notes where invoice_id = p_invoice_id;
  delete from public.dispatches where invoice_id = p_invoice_id;
  delete from public.invoice_lines where invoice_id = p_invoice_id;
  delete from public.invoices where id = p_invoice_id;
  delete from public.orders where id = v_inv.order_id;            -- its lines go with it
  perform set_config('apex.invoice_delete', 'off', true);

  -- 3. money: what was paid on it goes to the shop's other bills, then credit
  perform public.allocate_unallocated(v_inv.retailer_id);

  insert into public.audit_log (table_name, record_id, action, old_data, new_data, changed_by, brand_id)
  values ('invoice_delete', p_invoice_id::text, 'DELETE', v_snap,
          jsonb_build_object('reason', trim(p_reason), 'stock', v_stock, 'released', v_paid,
                             'credit_after', public.shop_credit(v_inv.retailer_id)),
          auth.uid(), v_inv.brand_id);

  return jsonb_build_object('invoice_no', v_inv.invoice_no, 'shop_name', v_inv.retailer_snapshot ->> 'shop_name',
           'retailer_id', v_inv.retailer_id, 'grand_total', v_inv.grand_total, 'released', v_paid,
           'credit_before', v_credit0, 'credit', public.shop_credit(v_inv.retailer_id), 'stock', v_stock);
end $function$;
revoke all on function public.delete_invoice(uuid, text, text) from public, anon;
grant execute on function public.delete_invoice(uuid, text, text) to authenticated;

grant create on schema public to app_definer;
alter function public.delete_invoice(uuid, text, text) owner to app_definer;
revoke create on schema public from app_definer;
