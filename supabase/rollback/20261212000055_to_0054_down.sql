-- Rollback of 0055 (supply chain step 1): back to 0054.
-- Removes purchase orders, goods receipts, batches and exchange rates, and the
-- stock movements that point to batches (refused if any exist: undo the
-- receipts first, or accept losing that stock history by deleting them by hand).
do $$
begin
  if exists (select 1 from public.stock_movements where batch_id is not null) then
    raise exception 'Rollback refused: stock movements belong to batches (supply chain receipts exist)';
  end if;
end $$;

drop view public.batch_stock;

drop function public.qc_receipt_line(uuid, numeric, numeric, uuid, text);
drop function public.receive_supply_order(uuid, uuid, date, text, text, text, jsonb);
drop function public.site_rejected_warehouse(uuid);
drop function public.close_supply_order(uuid, text);
drop function public.cancel_supply_order(uuid, text);
drop function public.move_supply_order(uuid, text, text);
drop function public.save_supply_order(uuid, uuid, text, numeric, date, text, uuid, date, date, date, date, text, numeric, text, jsonb);
drop function public.supply_order_totals(uuid);
drop function public.supply_order_event(uuid, text, text);
drop function public.save_exchange_rate(text, date, numeric, text);

drop table public.goods_receipt_lines;
drop table public.goods_receipts;
drop table public.supply_order_events;
drop table public.supply_order_lines;
drop table public.supply_orders;
drop table public.exchange_rates;

alter table public.stock_movements drop constraint stock_movements_batch_fkey;
drop index public.stock_movements_batch_idx;
alter table public.stock_movements drop column batch_id;
drop table public.stock_batches;

-- Availability as before 0055 (every warehouse counts).
create or replace view public.product_stock as
 select p.id as product_id,
    coalesce(oh.on_hand, 0::numeric) as on_hand,
    coalesce(r.reserved, 0::numeric) as reserved,
    coalesce(oh.on_hand, 0::numeric) - coalesce(r.reserved, 0::numeric) as available,
    p.min_stock_qty,
    (coalesce(oh.on_hand, 0::numeric) - coalesce(r.reserved, 0::numeric)) <= p.min_stock_qty as is_low,
    p.brand_id,
    (coalesce(oh.on_hand, 0::numeric) - coalesce(r.reserved, 0::numeric)) <= 0::numeric as is_out
   from public.products p
     left join ( select stock_on_hand.product_id, sum(stock_on_hand.on_hand) as on_hand
                   from public.stock_on_hand
                  group by stock_on_hand.product_id) oh on oh.product_id = p.id
     left join public.stock_reserved r on r.product_id = p.id
  where public.is_active_user() and (p.brand_id = any ((( select public.my_brand_ids() as my_brand_ids))::uuid[]));

create or replace function public.product_available(p_product_id uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select sum(qty) from public.stock_movements where product_id = p_product_id), 0)
       - coalesce((select sum(il.qty)
                     from public.invoice_lines il
                     join public.invoices i on i.id = il.invoice_id
                     left join public.dispatches d on d.invoice_id = i.id
                    where il.product_id = p_product_id and i.status = 'issued'
                      and (d.id is null or d.status = 'picking')), 0)
$$;

drop trigger stock_movements_dispatch_warehouse on public.stock_movements;
drop function public.dispatch_warehouse_guard();
drop trigger order_lines_sellable on public.order_lines;
drop function public.order_line_sellable_guard();
drop function public.require_supply_chain();
drop function public.supply_chain_on();

alter table public.suppliers
  drop column supplier_kind, drop column country, drop column currency, drop column local_name,
  drop column wechat, drop column website, drop column moq, drop column categories, drop column rating;
alter table public.warehouses drop column purpose, drop column site;
alter table public.products drop column item_type;
alter table public.company_settings drop column supply_chain;
