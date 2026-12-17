-- Rollback of 0064 (product costing: BOM, packing jobs, transfers): back to 0063.
-- Refused while any packing job, transfer, bill of materials or cost sheet exists
-- (they moved stock or carry decisions that would be lost).
do $$
begin
  if exists (select 1 from public.packing_jobs) or exists (select 1 from public.stock_transfers)
     or exists (select 1 from public.bom_lines) or exists (select 1 from public.product_costing) then
    raise exception 'Rollback refused: costing records exist';
  end if;
  if exists (select 1 from public.expense_categories where in_product_cost) then
    raise exception 'Rollback refused: expense categories are marked as part of product cost';
  end if;
end $$;

drop function public.add_cost_expense_categories();
alter table public.expense_categories drop column in_product_cost;

drop view public.batch_stock;
create view public.batch_stock with (security_invoker = true) as
select b.id as batch_id, b.batch_no, b.product_id, p.name as product_name, p.sku, p.item_type,
       b.source_type, b.source_id, b.supplier_id, b.unit_cost, b.cost_status, b.received_on,
       sm.warehouse_id, w.name as warehouse_name, w.purpose, w.site,
       sum(sm.qty) as qty,
       b.goods_cost, b.landed_cost, b.shipment_id, s.shipment_no
  from public.stock_batches b
  join public.products p on p.id = b.product_id
  join public.stock_movements sm on sm.batch_id = b.id
  join public.warehouses w on w.id = sm.warehouse_id
  left join public.shipments s on s.id = b.shipment_id
 group by b.id, p.id, sm.warehouse_id, w.id, s.id;
revoke all on public.batch_stock from public, anon, authenticated;
grant select on public.batch_stock to authenticated;

drop function public.cancel_transfer(uuid, text);
drop function public.set_transfer_freight(uuid, numeric, uuid, text);
drop function public.receive_transfer(uuid, date, jsonb);
drop function public.transfer_recost(uuid);
drop function public.send_transfer(uuid, uuid, date, text, text, text, text, jsonb);
drop function public.cancel_packing(uuid, text);
drop function public.record_packing(uuid, uuid, date, numeric, numeric, text);
drop function public.packing_take(uuid, text, uuid, text, uuid, numeric, date);
drop function public.apply_costing_price(uuid, numeric, numeric);
drop function public.save_product_costing(uuid, text, numeric, numeric, numeric, numeric, numeric, numeric, text);
drop function public.save_bom(uuid, jsonb);
drop function public.refresh_product_cost(uuid);
drop function public.batch_cost_parts(uuid);
drop function public.require_supply_desk();
drop function public.require_supply_floor();

drop view public.stock_in_transit;
drop view public.product_bom;

drop table public.stock_transfer_lines;
drop table public.stock_transfers;
drop table public.packing_job_lines;
drop table public.packing_jobs;
drop table public.product_costing;
drop table public.bom_lines;

alter table public.stock_batches drop constraint stock_batches_parent_fkey;
alter table public.stock_batches drop column parent_batch_id, drop column cost_parts;
alter table public.stock_batches drop constraint stock_batches_source_type_check;
alter table public.stock_batches add constraint stock_batches_source_type_check
  check (source_type in ('supply_order', 'opening', 'work_order', 'other'));
