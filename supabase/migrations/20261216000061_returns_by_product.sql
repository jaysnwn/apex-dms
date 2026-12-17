-- =============================================================================
-- Returns by product, item condition, damaged goods (0061)
--
-- Asked by Jay 16 Dec 2026: take a product back from a shop without knowing
-- the invoice, give a credit note for it, say whether the item is good, damaged
-- or has a problem, and keep a list of everything returned and of what is
-- damaged.
--
--   1. credit_note_lines.item_condition (good / damaged / defective) + problem.
--      NULL = a return recorded before 0061.
--   2. credit_notes.return_id: one return can cover several invoices, and a GST
--      credit note is for one invoice. The notes of one return share this id.
--      It also makes a repeated save (double click, lost connection) harmless.
--   3. damaged_goods_warehouse(): the site's Rejected warehouse (0055), made as
--      "Damaged goods" the first time something damaged comes back. Its stock is
--      not available for sale and cannot be dispatched (0055).
--   4. create_credit_note(): same arguments; each line may carry condition and
--      problem. Good → back to the warehouse it left from (an open one if
--      that is closed now); the other two → Damaged goods. Lines without a condition behave exactly as before. Also
--      fixed: the same invoice line twice on one note could return more than
--      was sold.
--   5. returnable_items(shop): every dispatched invoice line with something left
--      to return, oldest invoice first.
--   6. record_shop_return(): one return, one credit note per invoice, all or nothing.
--   7. returned_items: the list of everything returned.
--   8. inventory_valuation: units in a Rejected warehouse no longer count as
--      stock on hand or stock value (product_stock already left them out). The
--      average cost is worked out as before.
--
-- Rollback: supabase/rollback/20261216000061_to_0060_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1–2. Columns
-- -----------------------------------------------------------------------------
alter table public.credit_note_lines
  add column item_condition text constraint credit_note_lines_condition_check
    check (item_condition is null or item_condition in ('good', 'damaged', 'defective')),
  add column problem text constraint credit_note_lines_problem_check
    check (problem is null or length(problem) between 1 and 200);
comment on column public.credit_note_lines.item_condition is 'good = back to stock; damaged / defective = Damaged goods warehouse. NULL = recorded before 0061.';

alter table public.credit_notes add column return_id uuid;
comment on column public.credit_notes.return_id is 'The return this credit note belongs to: one return makes one note per invoice. NULL = recorded before 0061.';
create index credit_notes_return_idx on public.credit_notes (return_id) where return_id is not null;

-- -----------------------------------------------------------------------------
-- 3. Where damaged returns go
-- -----------------------------------------------------------------------------
create or replace function public.damaged_goods_warehouse(p_from_warehouse uuid, p_product_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid;
  v_site   text;
  v_brand  uuid;
  v_id     uuid;
  v_base   text;
  v_name   text;
  v_n      integer := 1;
begin
  select tenant_id, site into v_tenant, v_site from public.warehouses where id = p_from_warehouse;
  if v_tenant is null then raise exception 'Warehouse not found' using errcode = 'P0001'; end if;
  select brand_id into v_brand from public.products where id = p_product_id;
  -- two first returns at the same moment make one warehouse, not two
  perform pg_advisory_xact_lock(hashtextextended('damaged_goods:' || v_tenant::text, 0));

  select id into v_id from public.warehouses
   where purpose = 'rejected' and is_active and coalesce(site, '') = coalesce(v_site, '')
     and (brand_id is null or brand_id = v_brand)
   order by created_at, id limit 1;
  if v_id is not null then return v_id; end if;

  v_base := 'Damaged goods' || coalesce(' ' || v_site, '');
  v_name := v_base;
  while exists (select 1 from public.warehouses where lower(name) = lower(v_name)) loop
    v_n := v_n + 1;
    v_name := v_base || ' ' || v_n;
  end loop;
  insert into public.warehouses (name, brand_id, purpose, site)
  values (v_name, null, 'rejected', v_site)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.damaged_goods_warehouse(uuid, uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. One credit note (one invoice)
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
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found or v_inv.status <> 'issued' then raise exception 'Invoice not found or cancelled' using errcode = 'P0001'; end if;
  perform 1 from public.retailers where id = v_inv.retailer_id for update;   -- serialise money moves per shop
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
         round_off = v_grand - v_sum, grand_total = v_grand, restock = v_good
   where id = v_cn;

  -- Money already applied beyond what the invoice now owes goes to the shop's
  -- other unpaid bills; what is left stays as shop credit for the next bill.
  perform public.release_excess_credit(p_invoice_id);
  perform public.allocate_unallocated(v_inv.retailer_id);
  return v_cn;
end $$;

-- -----------------------------------------------------------------------------
-- 5. What a shop can still return, oldest invoice first
-- -----------------------------------------------------------------------------
-- One JSON value, so a shop with more than 1,000 lines is not cut short by the
-- API. Read with the caller's own rights. written_off: the invoice has an active
-- write-off, which must be undone before anything on it can be returned.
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
revoke all on function public.returnable_items(uuid) from public, anon;
grant execute on function public.returnable_items(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. One return from a shop: a credit note for each invoice it touches
-- -----------------------------------------------------------------------------
-- p_lines: [{invoice_line_id, qty, condition, problem}]. Returns the credit notes.
create or replace function public.record_shop_return(p_retailer_id uuid, p_lines jsonb, p_note text default null, p_return_id uuid default null)
returns uuid[] language plpgsql security definer set search_path = public as $$
declare
  v_ret   uuid := coalesce(p_return_id, gen_random_uuid());
  v_ids   uuid[];
  v_inv   record;
  v_cn    uuid;
  v_why   text;
begin
  if not public.has_role('super_admin', 'manager', 'billing') then
    raise exception 'Only office staff can record returns' using errcode = '42501';
  end if;
  perform 1 from public.retailers where id = p_retailer_id for update;   -- serialise money moves per shop
  if not found then raise exception 'Retailer not found' using errcode = 'P0002'; end if;
  -- Shop first, then its invoices, like a payment. An invoice edit goes the other
  -- way round, so do not wait for one: say so, instead of both being stuck.
  if jsonb_typeof(p_lines) = 'array' then
    begin
      perform 1 from public.invoices
       where id in (select il.invoice_id from jsonb_array_elements(p_lines) l join public.invoice_lines il on il.id = (l ->> 'invoice_line_id')::uuid)
       order by id for update nowait;
    exception when lock_not_available then
      raise exception 'Someone else is changing this invoice right now. Nothing was saved; try again in a moment.' using errcode = 'P0001';
    end;
  end if;

  -- the same return sent twice: give back what the first one made
  select array_agg(id order by credit_note_no) into v_ids
    from public.credit_notes where return_id = v_ret and retailer_id = p_retailer_id;
  if v_ids is not null then return v_ids; end if;

  if jsonb_typeof(p_lines) is distinct from 'array'
     or not exists (select 1 from jsonb_array_elements(p_lines) l where (l ->> 'qty')::numeric > 0) then
    raise exception 'Add at least one item' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l
              where (l ->> 'qty')::numeric > 0 and coalesce(l ->> 'condition', '') not in ('good', 'damaged', 'defective')) then
    raise exception 'Choose the condition of each item' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l
              where not exists (select 1 from public.invoice_lines il join public.invoices i on i.id = il.invoice_id
                                 where il.id = (l ->> 'invoice_line_id')::uuid and i.retailer_id = p_retailer_id)) then
    raise exception 'An item is not on this shop''s invoices' using errcode = 'P0001';
  end if;

  v_ids := array[]::uuid[];
  for v_inv in
    select i.id, jsonb_agg(l.j order by l.n) as lines
      from jsonb_array_elements(p_lines) with ordinality l(j, n)
      join public.invoice_lines il on il.id = (l.j ->> 'invoice_line_id')::uuid
      join public.invoices i on i.id = il.invoice_id
     where (l.j ->> 'qty')::numeric > 0
     group by i.id, i.invoice_date, i.created_at
     order by i.invoice_date, i.created_at, i.id
  loop
    -- shown on the shop's statement, so in plain words
    select string_agg(distinct
             case l ->> 'condition' when 'good' then 'Good condition'
                                    when 'damaged' then 'Damaged' else 'Has a problem' end
             || case when l ->> 'condition' <> 'good' and nullif(trim(l ->> 'problem'), '') is not null
                     then ': ' || trim(l ->> 'problem') else '' end, '; ')
      into v_why from jsonb_array_elements(v_inv.lines) l;
    v_cn := public.create_credit_note(v_inv.id, left(concat_ws(' · ', 'Returned', v_why, nullif(trim(p_note), '')), 500), false, v_inv.lines);
    update public.credit_notes set return_id = v_ret where id = v_cn;
    v_ids := v_ids || v_cn;
  end loop;
  return v_ids;
end $$;
revoke all on function public.record_shop_return(uuid, jsonb, text, uuid) from public, anon;
grant execute on function public.record_shop_return(uuid, jsonb, text, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Everything returned, one row per item
-- -----------------------------------------------------------------------------
-- condition of a return from before 0061: good when it went back to stock,
-- otherwise 'not_stocked' (nobody said what was wrong with it).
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

-- -----------------------------------------------------------------------------
-- 8. Stock value leaves out damaged / rejected units
-- -----------------------------------------------------------------------------
create or replace view public.inventory_valuation
with (security_invoker = true) as
select p.id as product_id, p.name, p.sku, p.brand_id, b.name as brand_name,
       coalesce(sum(sm.qty) filter (where w.purpose is distinct from 'rejected'), 0) as on_hand,
       coalesce(
         sum(sm.qty * coalesce(sb.unit_cost, sm.unit_cost)) filter (where sm.movement_type in ('opening', 'stock_in') and coalesce(sb.unit_cost, sm.unit_cost) is not null)
           / nullif(sum(sm.qty) filter (where sm.movement_type in ('opening', 'stock_in') and coalesce(sb.unit_cost, sm.unit_cost) is not null), 0),
         case when p.purchase_cost_mode = 'inclusive' then p.purchase_cost / (1 + p.gst_rate / 100) else p.purchase_cost end
       )::numeric(12,2) as avg_cost,
       (coalesce(sum(sm.qty) filter (where w.purpose is distinct from 'rejected'), 0) * coalesce(
         sum(sm.qty * coalesce(sb.unit_cost, sm.unit_cost)) filter (where sm.movement_type in ('opening', 'stock_in') and coalesce(sb.unit_cost, sm.unit_cost) is not null)
           / nullif(sum(sm.qty) filter (where sm.movement_type in ('opening', 'stock_in') and coalesce(sb.unit_cost, sm.unit_cost) is not null), 0),
         case when p.purchase_cost_mode = 'inclusive' then p.purchase_cost / (1 + p.gst_rate / 100) else p.purchase_cost end
       ))::numeric(14,2) as stock_value
  from public.products p
  join public.brands b on b.id = p.brand_id
  left join public.stock_movements sm on sm.product_id = p.id
  left join public.stock_batches sb on sb.id = sm.batch_id
  left join public.warehouses w on w.id = sm.warehouse_id
 group by p.id, b.name;

-- -----------------------------------------------------------------------------
-- Owners: every owner-rights function sits inside the fence
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.damaged_goods_warehouse(uuid, uuid) owner to app_definer;
alter function public.create_credit_note(uuid, text, boolean, jsonb) owner to app_definer;
alter function public.record_shop_return(uuid, jsonb, text, uuid) owner to app_definer;
revoke create on schema public from app_definer;

-- -----------------------------------------------------------------------------
-- Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0061 check failed: owner-rights function outside the fence';
  end if;
  if (select count(*) from public.returned_items) <> (select count(*) from public.credit_note_lines cl
        join public.credit_notes c on c.id = cl.credit_note_id and c.status = 'issued') then
    raise exception '0061 check failed: a returned item is missing from the list';
  end if;
end $$;
