-- Rollback of 0061 (returns by product, item condition, damaged goods): back to 0060.
-- Refused once a return carries a condition: the note of what was damaged would be lost.
-- To undo only the screens, promote the previous app version; it works with 0061.
do $$
begin
  if exists (select 1 from public.credit_note_lines where item_condition is not null) then
    raise exception 'Rollback refused: returns with an item condition exist';
  end if;
end $$;

drop view public.returned_items;
drop function public.record_shop_return(uuid, jsonb, text, uuid);
drop function public.returnable_items(uuid);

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
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found or v_inv.status <> 'issued' then raise exception 'Invoice not found or cancelled' using errcode = 'P0001'; end if;
  perform 1 from public.retailers where id = v_inv.retailer_id for update;   -- serialise money moves per shop
  if coalesce(jsonb_array_length(p_lines), 0) = 0 then raise exception 'Choose at least one line' using errcode = 'P0001'; end if;
  select warehouse_id into v_wh from public.dispatches where invoice_id = p_invoice_id and status in ('dispatched', 'delivered');

  insert into public.credit_notes (credit_note_no, fy, invoice_id, retailer_id, note_date, reason, restock,
                                   taxable_total, grand_total, created_by)
  values (public.brand_document_number(v_inv.brand_id, 'CN', v_date), public.fy_label(v_date), p_invoice_id, v_inv.retailer_id, v_date,
          trim(p_reason), coalesce(p_restock, false) and v_wh is not null, 0, 0.01, auth.uid())
  returning id into v_cn;

  for v_l in select * from jsonb_array_elements(p_lines) loop
    v_qty := (v_l ->> 'qty')::numeric;
    continue when v_qty is null or v_qty <= 0;
    select * into v_il from public.invoice_lines where id = (v_l ->> 'invoice_line_id')::uuid and invoice_id = p_invoice_id;
    if not found then raise exception 'Line does not belong to this invoice' using errcode = 'P0001'; end if;
    select coalesce(sum(cl.qty), 0) into v_done
      from public.credit_note_lines cl join public.credit_notes c on c.id = cl.credit_note_id
     where cl.invoice_line_id = v_il.id and c.status = 'issued' and c.id <> v_cn;
    if v_qty > v_il.qty - v_done then
      raise exception 'Only % of % can still be returned', trim_scale(v_il.qty - v_done), v_il.product_name using errcode = 'P0001';
    end if;
    v_r := v_qty / v_il.qty;
    v_tx := round(v_il.taxable_value * v_r, 2);
    v_c := round(v_il.cgst * v_r, 2); v_s := round(v_il.sgst * v_r, 2); v_g := round(v_il.igst * v_r, 2);
    insert into public.credit_note_lines (credit_note_id, invoice_line_id, qty, taxable_value, cgst, sgst, igst, line_total)
    values (v_cn, v_il.id, v_qty, v_tx, v_c, v_s, v_g, v_tx + v_c + v_s + v_g);
    t_tx := t_tx + v_tx; t_c := t_c + v_c; t_s := t_s + v_s; t_g := t_g + v_g;
    if coalesce(p_restock, false) and v_wh is not null then
      insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reference_type, reference_id, reason, created_by)
      values (v_il.product_id, v_wh, 'credit_note_return', v_qty, 'credit_note', v_cn, 'Returned on credit note', auth.uid());
    end if;
  end loop;

  v_sum := t_tx + t_c + t_s + t_g;
  if v_sum <= 0 then raise exception 'Return amount must be more than zero' using errcode = 'P0001'; end if;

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
  if v_grand <= 0 then raise exception 'Nothing is left to return on this invoice' using errcode = 'P0001'; end if;

  update public.credit_notes
     set taxable_total = t_tx, cgst_total = t_c, sgst_total = t_s, igst_total = t_g,
         round_off = v_grand - v_sum, grand_total = v_grand
   where id = v_cn;

  -- Money already applied beyond what the invoice now owes goes to the shop's
  -- other unpaid bills; what is left stays as shop credit for the next bill.
  perform public.release_excess_credit(p_invoice_id);
  perform public.allocate_unallocated(v_inv.retailer_id);
  return v_cn;
end $$;

drop function public.damaged_goods_warehouse(uuid, uuid);

create or replace view public.inventory_valuation
with (security_invoker = true) as
select p.id as product_id, p.name, p.sku, p.brand_id, b.name as brand_name,
       coalesce(sum(sm.qty), 0) as on_hand,
       coalesce(
         sum(sm.qty * coalesce(sb.unit_cost, sm.unit_cost)) filter (where sm.movement_type in ('opening', 'stock_in') and coalesce(sb.unit_cost, sm.unit_cost) is not null)
           / nullif(sum(sm.qty) filter (where sm.movement_type in ('opening', 'stock_in') and coalesce(sb.unit_cost, sm.unit_cost) is not null), 0),
         case when p.purchase_cost_mode = 'inclusive' then p.purchase_cost / (1 + p.gst_rate / 100) else p.purchase_cost end
       )::numeric(12,2) as avg_cost,
       (coalesce(sum(sm.qty), 0) * coalesce(
         sum(sm.qty * coalesce(sb.unit_cost, sm.unit_cost)) filter (where sm.movement_type in ('opening', 'stock_in') and coalesce(sb.unit_cost, sm.unit_cost) is not null)
           / nullif(sum(sm.qty) filter (where sm.movement_type in ('opening', 'stock_in') and coalesce(sb.unit_cost, sm.unit_cost) is not null), 0),
         case when p.purchase_cost_mode = 'inclusive' then p.purchase_cost / (1 + p.gst_rate / 100) else p.purchase_cost end
       ))::numeric(14,2) as stock_value
  from public.products p
  join public.brands b on b.id = p.brand_id
  left join public.stock_movements sm on sm.product_id = p.id
  left join public.stock_batches sb on sb.id = sm.batch_id
 group by p.id, b.name;

drop index public.credit_notes_return_idx;
alter table public.credit_notes drop column return_id;
alter table public.credit_note_lines drop column item_condition, drop column problem;
