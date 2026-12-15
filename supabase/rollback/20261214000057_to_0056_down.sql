-- Rollback of 0057 (supply chain step 2: shipments and landed cost): back to 0056.
-- Refused while any shipment exists (their receipts and batch costs would lose
-- their link): cancel-and-delete test shipments by hand first if ever needed.
-- Batch costs already updated by landed cost keep their last value.
do $$
begin
  if exists (select 1 from public.shipments) then
    raise exception 'Rollback refused: shipments exist';
  end if;
end $$;

drop view public.batch_stock;
create view public.batch_stock with (security_invoker = true) as
select b.id as batch_id, b.batch_no, b.product_id, p.name as product_name, p.sku, p.item_type,
       b.source_type, b.source_id, b.supplier_id, b.unit_cost, b.cost_status, b.received_on,
       sm.warehouse_id, w.name as warehouse_name, w.purpose, w.site,
       sum(sm.qty) as qty
  from public.stock_batches b
  join public.products p on p.id = b.product_id
  join public.stock_movements sm on sm.batch_id = b.id
  join public.warehouses w on w.id = sm.warehouse_id
 group by b.id, p.id, sm.warehouse_id, w.id;
revoke all on public.batch_stock from public, anon, authenticated;
grant select on public.batch_stock to authenticated;

create or replace view public.inventory_valuation
with (security_invoker = true) as
select p.id as product_id, p.name, p.sku, p.brand_id, b.name as brand_name,
       coalesce(sum(sm.qty), 0) as on_hand,
       coalesce(
         sum(sm.qty * sm.unit_cost) filter (where sm.movement_type in ('opening', 'stock_in') and sm.unit_cost is not null)
           / nullif(sum(sm.qty) filter (where sm.movement_type in ('opening', 'stock_in') and sm.unit_cost is not null), 0),
         case when p.purchase_cost_mode = 'inclusive' then p.purchase_cost / (1 + p.gst_rate / 100) else p.purchase_cost end
       )::numeric(12,2) as avg_cost,
       (coalesce(sum(sm.qty), 0) * coalesce(
         sum(sm.qty * sm.unit_cost) filter (where sm.movement_type in ('opening', 'stock_in') and sm.unit_cost is not null)
           / nullif(sum(sm.qty) filter (where sm.movement_type in ('opening', 'stock_in') and sm.unit_cost is not null), 0),
         case when p.purchase_cost_mode = 'inclusive' then p.purchase_cost / (1 + p.gst_rate / 100) else p.purchase_cost end
       ))::numeric(14,2) as stock_value
  from public.products p
  join public.brands b on b.id = p.brand_id
  left join public.stock_movements sm on sm.product_id = p.id
 group by p.id, b.name;

drop function public.finalize_shipment_costs(uuid, boolean, text);
drop function public.delete_shipment_cost(uuid);
drop function public.save_shipment_cost(uuid, uuid, text, uuid, text, date, text, numeric, numeric, text, boolean, text);
drop function public.cancel_shipment(uuid, text);
drop function public.move_shipment(uuid, text, date, text);
drop function public.save_shipment(uuid, text, uuid, text, text, text, text, date, date, text, date, text, jsonb);
drop function public.order_line_unshipped(uuid, uuid);
drop function public.shipment_event(uuid, text, text);
drop function public.recost_shipment(uuid);
drop function public.shipment_cost_basis(uuid);
drop function public.shipment_allocation(uuid);

-- Goods receipt as in 0055.
drop function public.receive_supply_order(uuid, uuid, date, text, text, text, jsonb, uuid);
-- Receive goods against an approved order.
-- Lines: [{order_line_id, received, damaged, short}]. received counts every unit
-- that arrived (damaged included); damaged go straight to Rejected; short are
-- units the supplier will not send (they close the line without stock).
create or replace function public.receive_supply_order(
  p_order_id uuid, p_warehouse_id uuid, p_received_on date, p_vehicle text, p_transporter text, p_notes text, p_lines jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_o       public.supply_orders%rowtype;
  v_wh      public.warehouses%rowtype;
  v_rej     uuid;
  v_grn     uuid;
  v_line    jsonb;
  v_ol      public.supply_order_lines%rowtype;
  v_recv    numeric;
  v_dmg     numeric;
  v_short   numeric;
  v_cost    numeric;
  v_batch   uuid;
  v_any     boolean := false;
  v_date    date := coalesce(p_received_on, (now() at time zone 'Asia/Kolkata')::date);
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager', 'warehouse') then
    raise exception 'Not allowed to receive goods' using errcode = '42501';
  end if;
  select * into v_o from public.supply_orders where id = p_order_id for update;
  if not found then raise exception 'Purchase order not found' using errcode = 'P0002'; end if;
  if v_o.status not in ('approved', 'ordered', 'in_production', 'ready', 'partly_received') then
    raise exception 'Goods can be received only against an approved order that is still open' using errcode = 'P0001';
  end if;
  if v_date > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'The received date cannot be in the future' using errcode = 'P0001';
  end if;
  select * into v_wh from public.warehouses where id = p_warehouse_id and is_active;
  if not found then raise exception 'Choose where the goods are received' using errcode = 'P0001'; end if;
  if v_wh.purpose is distinct from 'qc_hold' and v_wh.purpose is distinct from 'receiving' then
    raise exception 'Receive into a Receiving or QC hold warehouse, so the goods are checked before use'
      using errcode = 'P0001', hint = 'NOT_HOLD';
  end if;
  if jsonb_typeof(p_lines) <> 'array' then raise exception 'Enter what arrived' using errcode = 'P0001'; end if;

  insert into public.goods_receipts (grn_no, order_id, warehouse_id, received_on, vehicle_no, transporter, notes)
  values (public.next_document_number('GRN', v_date), p_order_id, p_warehouse_id, v_date,
          nullif(trim(p_vehicle), ''), nullif(trim(p_transporter), ''), nullif(trim(p_notes), ''))
  returning id into v_grn;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_recv  := round(coalesce((v_line ->> 'received')::numeric, 0), 3);
    v_dmg   := round(coalesce((v_line ->> 'damaged')::numeric, 0), 3);
    v_short := round(coalesce((v_line ->> 'short')::numeric, 0), 3);
    continue when v_recv = 0 and v_short = 0;
    if v_recv < 0 or v_dmg < 0 or v_short < 0 then raise exception 'Quantities cannot be negative' using errcode = 'P0001'; end if;
    if v_dmg > v_recv then raise exception 'Damaged cannot be more than received' using errcode = 'P0001'; end if;
    select * into v_ol from public.supply_order_lines
     where id = (v_line ->> 'order_line_id')::uuid and order_id = p_order_id for update;
    if not found then raise exception 'A line does not belong to this order' using errcode = 'P0001'; end if;
    if v_ol.received_qty + v_ol.short_qty + v_recv + v_short > v_ol.qty then
      raise exception 'Line %: more than ordered (ordered %, already received %, short %)',
        v_ol.line_no, trim_scale(v_ol.qty), trim_scale(v_ol.received_qty), trim_scale(v_ol.short_qty)
        using errcode = 'P0001', hint = 'OVER_ORDER';
    end if;
    v_any := true;
    v_batch := null;

    if v_recv > 0 then
      v_cost := round(v_ol.unit_price * case when v_o.currency = 'INR' then 1 else v_o.exchange_rate end, 4);
      insert into public.stock_batches (batch_no, product_id, source_type, source_id, supplier_id, unit_cost, cost_status, received_on)
      values (public.next_document_number('LOT', v_date), v_ol.product_id, 'supply_order', p_order_id, v_o.supplier_id,
              v_cost, 'estimated', v_date)
      returning id into v_batch;
      if v_recv - v_dmg > 0 then
        insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type, reference_id,
                                            reference_no, reason, batch_id, movement_date, created_by)
        values (v_ol.product_id, p_warehouse_id, 'stock_in', v_recv - v_dmg, v_cost, 'goods_receipt', v_grn,
                v_o.po_no, 'Received against ' || v_o.po_no, v_batch, v_date, auth.uid());
      end if;
      if v_dmg > 0 then
        v_rej := public.site_rejected_warehouse(p_warehouse_id);
        if v_rej is null then
          raise exception 'Add a Rejected warehouse for this site first, to hold damaged units' using errcode = 'P0001', hint = 'NO_REJECTED';
        end if;
        insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type, reference_id,
                                            reference_no, reason, batch_id, movement_date, created_by)
        values (v_ol.product_id, v_rej, 'stock_in', v_dmg, v_cost, 'goods_receipt', v_grn,
                v_o.po_no, 'Damaged on arrival · ' || v_o.po_no, v_batch, v_date, auth.uid());
      end if;
    end if;

    insert into public.goods_receipt_lines (receipt_id, order_line_id, product_id, batch_id, received_qty, damaged_qty, short_qty, qc_status)
    values (v_grn, v_ol.id, v_ol.product_id, v_batch, v_recv, v_dmg, v_short,
            case when v_recv - v_dmg > 0 then 'pending' else 'none' end);
    update public.supply_order_lines
       set received_qty = received_qty + v_recv, damaged_qty = damaged_qty + v_dmg, short_qty = short_qty + v_short
     where id = v_ol.id;
  end loop;

  if not v_any then raise exception 'Enter at least one quantity received or short' using errcode = 'P0001'; end if;

  update public.supply_orders
     set status = case when exists (select 1 from public.supply_order_lines
                                     where order_id = p_order_id and received_qty + short_qty < qty)
                       then 'partly_received' else 'received' end
   where id = p_order_id;
  perform public.supply_order_event(p_order_id, (select status from public.supply_orders where id = p_order_id),
                                    'Goods receipt ' || (select grn_no from public.goods_receipts where id = v_grn));
  return v_grn;
end $$;
revoke all on function public.receive_supply_order(uuid, uuid, date, text, text, text, jsonb) from public, anon;
grant execute on function public.receive_supply_order(uuid, uuid, date, text, text, text, jsonb) to authenticated;
grant create on schema public to app_definer;
alter function public.receive_supply_order(uuid, uuid, date, text, text, text, jsonb) owner to app_definer;
revoke create on schema public from app_definer;

alter table public.stock_batches drop constraint stock_batches_shipment_fkey;
alter table public.stock_batches drop column shipment_id, drop column goods_cost, drop column landed_cost;
alter table public.goods_receipts drop constraint goods_receipts_shipment_fkey;
drop index public.goods_receipts_shipment_idx;
alter table public.goods_receipts drop column shipment_id;

drop table public.shipment_events;
drop table public.shipment_costs;
drop table public.shipment_lines;
drop table public.shipments;
