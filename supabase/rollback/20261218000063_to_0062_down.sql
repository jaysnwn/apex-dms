-- Rollback of 0063 (replacements): back to 0062.
-- Refused once a replacement exists: 0062 has nowhere to keep it. To undo only the
-- screens, promote the previous Vercel deployment; it works with 0063.
do $$
begin
  if exists (select 1 from public.replacements) then
    raise exception 'Rollback refused: replacements exist';
  end if;
end $$;

drop view public.returned_items;
create view public.returned_items with (security_invoker = true) as
select cl.id, c.id as credit_note_id, c.credit_note_no, c.return_id, c.note_date, c.created_at, c.created_by, c.reason,
       c.retailer_id, r.shop_name, r.billing_city,
       i.id as invoice_id, i.invoice_no, i.invoice_date, i.brand_id,
       il.product_id, il.product_name, il.sku, il.unit_code,
       cl.qty, cl.line_total,
       coalesce(cl.item_condition, case when c.restock then 'good' else 'not_stocked' end) as condition,
       cl.problem
  from public.credit_note_lines cl
  join public.credit_notes c on c.id = cl.credit_note_id and c.status = 'issued'
  join public.invoice_lines il on il.id = cl.invoice_line_id
  join public.invoices i on i.id = c.invoice_id
  join public.retailers r on r.id = c.retailer_id;
revoke all on public.returned_items from public, anon, authenticated;
grant select on public.returned_items to authenticated;

create or replace function public.returnable_items(p_retailer_id uuid)
returns jsonb language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'invoice_line_id', x.line_id, 'invoice_id', x.invoice_id, 'invoice_no', x.invoice_no, 'invoice_date', x.invoice_date,
           'product_id', x.product_id, 'product_name', x.product_name, 'sku', x.sku, 'barcode', x.barcode, 'unit_code', x.unit_code,
           'qty', x.qty, 'returned', x.returned, 'line_total', x.line_total, 'written_off', x.written_off)
         order by x.invoice_date, x.created_at, x.invoice_no, x.line_no), '[]'::jsonb)
    from (
      select il.id as line_id, i.id as invoice_id, i.invoice_no, i.invoice_date, i.created_at, il.line_no,
             il.product_id, il.product_name, il.sku, p.barcode, il.unit_code, il.qty, il.line_total,
             coalesce((select sum(cl.qty) from public.credit_note_lines cl join public.credit_notes c on c.id = cl.credit_note_id
                        where cl.invoice_line_id = il.id and c.status = 'issued'), 0) as returned,
             exists (select 1 from public.invoice_write_offs w where w.invoice_id = i.id and w.status = 'active') as written_off
        from public.invoices i
        join public.dispatches d on d.invoice_id = i.id and d.status in ('dispatched', 'delivered')
        join public.invoice_lines il on il.invoice_id = i.id
        left join public.products p on p.id = il.product_id
       where i.retailer_id = p_retailer_id and i.status = 'issued' and not i.is_opening
    ) x
   where x.qty > x.returned
$$;

drop trigger credit_note_lines_replacement_guard on public.credit_note_lines;
drop trigger invoice_lines_replacement_guard on public.invoice_lines;
drop function public.credit_replacement(uuid);
drop function public.give_replacement(uuid);
drop function public.record_return(uuid, jsonb, text, uuid);
drop function public.give_replacement_line(uuid);
drop function public.replacement_guard();
drop table public.replacement_lines;
drop table public.replacements;
