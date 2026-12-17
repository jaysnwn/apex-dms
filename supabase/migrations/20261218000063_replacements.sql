-- =============================================================================
-- Replacements: the same product given for a faulty one (0063)
--
-- Asked by Jay 18 Dec 2026: a shop brings back a faulty item and gets the same
-- product, new, instead of a credit note.
--
--   1. replacements + replacement_lines. One slip (APX/REP/26-27/00001) per brand.
--      The faulty unit goes to Damaged goods, a new one leaves the stock for sale.
--      No money moves and the invoice stays as it is: the shop holds a new unit
--      against the same invoice line, so that unit can still come back later.
--   2. Not enough in stock: the rest waits (waiting_qty).
--      give_replacement() hands it over later, credit_replacement() gives a credit
--      note instead. Units kept for other shops' open invoices are not used.
--   3. record_return(): one return; each item gets a credit note or a replacement,
--      all saved together or not at all. Credit goes through record_shop_return.
--   4. While a unit waits, the shop does not hold it: it cannot be returned,
--      replaced again or taken off the invoice.
--   5. returned_items also lists replaced items. Columns added at the end; the old
--      ones keep their meaning (credit_note_id is empty for a replacement).
--
-- Stock movements use the existing types, told apart by reference_type
-- 'replacement': credit_note_return (faulty one in), stock_out (new one out).
--
-- Rollback: supabase/rollback/20261218000063_to_0062_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tables
-- -----------------------------------------------------------------------------
create table public.replacements (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id),
  replacement_no text not null,
  brand_id       uuid not null,
  retailer_id    uuid not null,
  replace_date   date not null,
  note           text check (note is null or length(note) <= 200),
  return_id      uuid not null,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  unique (tenant_id, replacement_no),
  unique (tenant_id, id),
  foreign key (tenant_id, brand_id) references public.brands (tenant_id, id),
  foreign key (tenant_id, retailer_id) references public.retailers (tenant_id, id),
  foreign key (tenant_id, created_by) references public.tenant_members (tenant_id, user_id)
);
comment on column public.replacements.return_id is 'Shared with the credit notes (credit_notes.return_id) made in the same return.';
create index replacements_retailer_idx on public.replacements (retailer_id, replace_date);
create index replacements_return_idx on public.replacements (return_id);
create index replacements_brand_idx on public.replacements (brand_id);

create table public.replacement_lines (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id),
  replacement_id  uuid not null,
  invoice_line_id uuid not null,
  product_id      uuid not null,
  qty             numeric(12,3) not null check (qty > 0),
  item_condition  text not null check (item_condition in ('damaged', 'defective')),
  problem         text check (problem is null or length(problem) between 1 and 200),
  given_qty       numeric(12,3) not null default 0 check (given_qty >= 0),
  given_at        timestamptz,
  credited_qty    numeric(12,3) not null default 0 check (credited_qty >= 0),
  waiting_qty     numeric(12,3) not null generated always as (qty - given_qty - credited_qty) stored,
  credit_note_id  uuid,
  created_at      timestamptz not null default now(),
  check (given_qty + credited_qty <= qty),
  foreign key (tenant_id, replacement_id) references public.replacements (tenant_id, id),
  foreign key (tenant_id, invoice_line_id) references public.invoice_lines (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  foreign key (tenant_id, credit_note_id) references public.credit_notes (tenant_id, id)
);
comment on column public.replacement_lines.credited_qty is 'Units that were waiting and got a credit note instead (credit_note_id).';
create index replacement_lines_replacement_idx on public.replacement_lines (replacement_id);
create index replacement_lines_invoice_line_idx on public.replacement_lines (invoice_line_id);
create index replacement_lines_product_idx on public.replacement_lines (product_id);
create index replacement_lines_credit_note_idx on public.replacement_lines (credit_note_id) where credit_note_id is not null;
create index replacement_lines_waiting_idx on public.replacement_lines (tenant_id) where waiting_qty > 0;

do $$
declare t text;
begin
  foreach t in array array['replacements', 'replacement_lines'] loop
    execute format('create trigger aa_tenant_stamp before insert or update of tenant_id on public.%I for each row execute function public.tenant_stamp()', t);
    execute format('create trigger %I after insert or delete or update on public.%I for each row execute function public.audit_row()', t || '_audit', t);
    execute format('create trigger %I before delete on public.%I for each row execute function public.prevent_mutation()', t || '_no_delete', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy definer_tenant_fence on public.%I for all to app_definer using (tenant_id = (select public.current_tenant_id())) with check (tenant_id = (select public.current_tenant_id()))', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to app_definer', t);
  end loop;
end $$;
create policy replacements_select on public.replacements for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.has_role('super_admin', 'manager', 'billing')));
create policy replacement_lines_select on public.replacement_lines for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and exists (select 1 from public.replacements r where r.id = replacement_lines.replacement_id));

-- -----------------------------------------------------------------------------
-- 2. A unit that waits is not with the shop
-- -----------------------------------------------------------------------------
create or replace function public.replacement_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_wait numeric;
  v_back numeric;
  v_il   public.invoice_lines%rowtype;
begin
  if tg_table_name = 'credit_note_lines' then
    select coalesce(sum(waiting_qty), 0) into v_wait from public.replacement_lines where invoice_line_id = new.invoice_line_id;
    if v_wait > 0 then
      select * into v_il from public.invoice_lines where id = new.invoice_line_id;
      select coalesce(sum(cl.qty), 0) into v_back
        from public.credit_note_lines cl join public.credit_notes c on c.id = cl.credit_note_id
       where cl.invoice_line_id = new.invoice_line_id and c.status = 'issued';
      if new.qty > v_il.qty - v_back - v_wait then
        raise exception '% of % already came back and is waiting for a replacement. Open that replacement to give credit instead.', trim_scale(v_wait), v_il.product_name
          using errcode = 'P0001', hint = 'REPLACEMENT_WAITING';
      end if;
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    if exists (select 1 from public.replacement_lines where invoice_line_id = old.id) then
      raise exception '% has a replacement and cannot be removed from the invoice', old.product_name using errcode = 'P0001';
    end if;
    return old;
  else
    select coalesce(sum(waiting_qty), 0) into v_wait from public.replacement_lines where invoice_line_id = new.id;
    if v_wait > 0 then
      select coalesce(sum(cl.qty), 0) into v_back
        from public.credit_note_lines cl join public.credit_notes c on c.id = cl.credit_note_id
       where cl.invoice_line_id = new.id and c.status = 'issued';
      if new.qty < v_back + v_wait then
        raise exception '% of % is waiting for a replacement; the quantity cannot go below that', trim_scale(v_wait), new.product_name using errcode = 'P0001';
      end if;
    end if;
    return new;
  end if;
end $$;
revoke all on function public.replacement_guard() from public, anon, authenticated;
create trigger credit_note_lines_replacement_guard before insert on public.credit_note_lines
  for each row execute function public.replacement_guard();
create trigger invoice_lines_replacement_guard before delete or update of qty on public.invoice_lines
  for each row execute function public.replacement_guard();

-- -----------------------------------------------------------------------------
-- 3. Handing over what is in stock
-- -----------------------------------------------------------------------------
-- Takes the waiting units of one line out of stock, as far as there is any: from
-- the warehouse the invoice left from first, then the same site, then the fullest.
-- Returns the units given.
create or replace function public.give_replacement_line(p_line_id uuid)
returns numeric language plpgsql security definer set search_path = public as $$
declare
  v_l     record;
  v_from  public.warehouses%rowtype;
  v_take  numeric;
  v_one   numeric;
  v_given numeric := 0;
  v_w     record;
begin
  select rl.*, r.replacement_no, r.brand_id, il.invoice_id into v_l
    from public.replacement_lines rl
    join public.replacements r on r.id = rl.replacement_id
    join public.invoice_lines il on il.id = rl.invoice_line_id
   where rl.id = p_line_id;
  v_take := v_l.waiting_qty;
  if v_take is null or v_take <= 0 then return 0; end if;
  perform 1 from public.products where id = v_l.product_id for update;   -- like a new invoice: the free stock is exact
  v_take := least(v_take, greatest(public.product_available(v_l.product_id), 0));
  if v_l.qty = trunc(v_l.qty) then v_take := trunc(v_take); end if;      -- never half a piece
  if v_take <= 0 then return 0; end if;

  select w.* into v_from from public.dispatches d join public.warehouses w on w.id = d.warehouse_id
   where d.invoice_id = v_l.invoice_id and d.status in ('dispatched', 'delivered');
  for v_w in
    select w.id, sum(sm.qty) as on_hand
      from public.warehouses w join public.stock_movements sm on sm.warehouse_id = w.id and sm.product_id = v_l.product_id
     where w.is_active and w.purpose is null and (w.brand_id is null or w.brand_id = v_l.brand_id)
     group by w.id
    having sum(sm.qty) > 0
     order by (w.id = v_from.id) desc, (w.site is not distinct from v_from.site) desc, sum(sm.qty) desc, w.id
  loop
    exit when v_given >= v_take;
    v_one := least(v_w.on_hand, v_take - v_given);
    if v_l.qty = trunc(v_l.qty) then v_one := trunc(v_one); end if;
    continue when v_one <= 0;
    insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reference_type, reference_id, reason, created_by)
    values (v_l.product_id, v_w.id, 'stock_out', -v_one, 'replacement', v_l.replacement_id, 'Replacement given ' || v_l.replacement_no, auth.uid());
    v_given := v_given + v_one;
  end loop;
  if v_given > 0 then
    update public.replacement_lines set given_qty = given_qty + v_given, given_at = now() where id = p_line_id;
  end if;
  return v_given;
end $$;
revoke all on function public.give_replacement_line(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. One return: credit notes and replacements together
-- -----------------------------------------------------------------------------
-- p_lines: [{invoice_line_id, qty, condition, problem, give}], give = 'credit'
-- (also when missing) or 'replacement'. Returns {credit_notes: [id], replacements: [id]}.
create or replace function public.record_return(p_retailer_id uuid, p_lines jsonb, p_note text default null, p_return_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ret    uuid := coalesce(p_return_id, gen_random_uuid());
  v_date   date := (now() at time zone 'Asia/Kolkata')::date;
  v_credit jsonb;
  v_swap   jsonb;
  v_cns    uuid[] := array[]::uuid[];
  v_reps   uuid[] := array[]::uuid[];
  v_b      record;
  v_l      record;
  v_rep    uuid;
  v_no     text;
  v_line   uuid;
  v_wh     uuid;
  v_left   numeric;
begin
  if not public.has_role('super_admin', 'manager', 'billing') then
    raise exception 'Only office staff can record returns' using errcode = '42501';
  end if;
  perform 1 from public.retailers where id = p_retailer_id for update;   -- the shop first, like every money change (0062)
  if not found then raise exception 'Retailer not found' using errcode = 'P0002'; end if;

  -- the same return sent twice: give back what the first one made
  select coalesce(array_agg(id order by credit_note_no), v_cns) into v_cns from public.credit_notes where return_id = v_ret and retailer_id = p_retailer_id;
  select coalesce(array_agg(id order by replacement_no), v_reps) into v_reps from public.replacements where return_id = v_ret and retailer_id = p_retailer_id;
  if cardinality(v_cns) + cardinality(v_reps) > 0 then
    return jsonb_build_object('credit_notes', to_jsonb(v_cns), 'replacements', to_jsonb(v_reps));
  end if;

  if jsonb_typeof(p_lines) is distinct from 'array'
     or not exists (select 1 from jsonb_array_elements(p_lines) l where (l ->> 'qty')::numeric > 0) then
    raise exception 'Add at least one item' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l where coalesce(l ->> 'give', 'credit') not in ('credit', 'replacement')) then
    raise exception 'Choose a credit note or a replacement for each item' using errcode = 'P0001';
  end if;
  select jsonb_agg(l) filter (where coalesce(l ->> 'give', 'credit') = 'credit'),
         jsonb_agg(l) filter (where l ->> 'give' = 'replacement')
    into v_credit, v_swap
    from jsonb_array_elements(p_lines) l where (l ->> 'qty')::numeric > 0;

  -- 1. what gets a credit note
  if v_credit is not null then
    v_cns := public.record_shop_return(p_retailer_id, v_credit, p_note, v_ret);
  end if;

  -- 2. what gets a replacement
  if v_swap is not null then
    if exists (select 1 from jsonb_array_elements(v_swap) l where coalesce(l ->> 'condition', '') not in ('damaged', 'defective')) then
      raise exception 'A replacement is for an item that is damaged or has a problem' using errcode = 'P0001';
    end if;
    if exists (select 1 from jsonb_array_elements(v_swap) l where l ->> 'condition' = 'defective' and nullif(trim(l ->> 'problem'), '') is null) then
      raise exception 'Write what is wrong with the item' using errcode = 'P0001';
    end if;
    if exists (select 1 from jsonb_array_elements(v_swap) l
                where not exists (select 1 from public.invoice_lines il join public.invoices i on i.id = il.invoice_id
                                   where il.id = (l ->> 'invoice_line_id')::uuid and i.retailer_id = p_retailer_id and i.status = 'issued')) then
      raise exception 'An item is not on this shop''s invoices' using errcode = 'P0001';
    end if;
    -- the invoices cannot change meanwhile
    perform 1 from public.invoices
      where id in (select il.invoice_id from jsonb_array_elements(v_swap) l join public.invoice_lines il on il.id = (l ->> 'invoice_line_id')::uuid)
      order by id for update;

    for v_b in
      select i.brand_id, jsonb_agg(l.j order by il.product_id, l.n) as lines
        from jsonb_array_elements(v_swap) with ordinality l(j, n)
        join public.invoice_lines il on il.id = (l.j ->> 'invoice_line_id')::uuid
        join public.invoices i on i.id = il.invoice_id
       group by i.brand_id order by i.brand_id
    loop
      v_no := public.next_document_number('REP', v_date);
      insert into public.replacements (replacement_no, brand_id, retailer_id, replace_date, note, return_id, created_by)
      values (v_no, v_b.brand_id, p_retailer_id, v_date, left(nullif(trim(p_note), ''), 200), v_ret, auth.uid())
      returning id into v_rep;
      for v_l in
        select il.id, il.invoice_id, il.product_id, il.product_name, il.qty as sold, (x ->> 'qty')::numeric as qty,
               x ->> 'condition' as condition, left(nullif(trim(x ->> 'problem'), ''), 200) as problem
          from jsonb_array_elements(v_b.lines) with ordinality t(x, n) join public.invoice_lines il on il.id = (x ->> 'invoice_line_id')::uuid
         order by n
      loop
        select warehouse_id into v_wh from public.dispatches where invoice_id = v_l.invoice_id and status in ('dispatched', 'delivered');
        if v_wh is null then
          raise exception 'These goods have not been dispatched yet, so nothing can come back' using errcode = 'P0001', hint = 'NOT_DISPATCHED';
        end if;
        -- what the shop holds: sold, less what came back, less what waits for a new one
        v_left := v_l.sold
          - coalesce((select sum(cl.qty) from public.credit_note_lines cl join public.credit_notes c on c.id = cl.credit_note_id
                       where cl.invoice_line_id = v_l.id and c.status = 'issued'), 0)
          - coalesce((select sum(waiting_qty) from public.replacement_lines where invoice_line_id = v_l.id), 0);
        if v_l.qty > v_left then
          raise exception 'Only % of % can be replaced', trim_scale(v_left), v_l.product_name using errcode = 'P0001';
        end if;
        insert into public.replacement_lines (replacement_id, invoice_line_id, product_id, qty, item_condition, problem)
        values (v_rep, v_l.id, v_l.product_id, v_l.qty, v_l.condition, v_l.problem)
        returning id into v_line;
        insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reference_type, reference_id, reason, created_by)
        values (v_l.product_id, public.damaged_goods_warehouse(v_wh, v_l.product_id), 'credit_note_return', v_l.qty, 'replacement', v_rep,
                concat_ws(': ', case v_l.condition when 'damaged' then 'Came back damaged' else 'Came back with a problem' end, v_l.problem), auth.uid());
        perform public.give_replacement_line(v_line);
      end loop;
      v_reps := v_reps || v_rep;
    end loop;
  end if;
  return jsonb_build_object('credit_notes', to_jsonb(v_cns), 'replacements', to_jsonb(v_reps));
end $$;
revoke all on function public.record_return(uuid, jsonb, text, uuid) from public, anon;
grant execute on function public.record_return(uuid, jsonb, text, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Later: give what was waiting, or credit instead
-- -----------------------------------------------------------------------------
create or replace function public.give_replacement(p_replacement_id uuid)
returns numeric language plpgsql security definer set search_path = public as $$
declare
  v_r     public.replacements%rowtype;
  v_l     record;
  v_given numeric := 0;
begin
  if not public.has_role('super_admin', 'manager', 'billing') then
    raise exception 'Only office staff can give a replacement' using errcode = '42501';
  end if;
  perform 1 from public.retailers where id = (select retailer_id from public.replacements where id = p_replacement_id) for update;
  select * into v_r from public.replacements where id = p_replacement_id for update;
  if not found then raise exception 'Replacement not found' using errcode = 'P0002'; end if;
  if not public.can_access_brand(v_r.brand_id) then raise exception 'You do not have access to this brand' using errcode = '42501'; end if;
  if not exists (select 1 from public.replacement_lines where replacement_id = p_replacement_id and waiting_qty > 0) then
    raise exception 'Nothing is waiting on this replacement' using errcode = 'P0001';
  end if;
  for v_l in select id from public.replacement_lines where replacement_id = p_replacement_id and waiting_qty > 0 order by product_id, id loop
    v_given := v_given + public.give_replacement_line(v_l.id);
  end loop;
  if v_given = 0 then
    raise exception 'Still out of stock. Nothing was given.' using errcode = 'P0001', hint = 'STOCK_SHORT';
  end if;
  return v_given;
end $$;
revoke all on function public.give_replacement(uuid) from public, anon;
grant execute on function public.give_replacement(uuid) to authenticated;

create or replace function public.credit_replacement(p_line_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_r    public.replacements%rowtype;
  v_l    public.replacement_lines%rowtype;
  v_wait numeric;
  v_inv  uuid;
  v_cn   uuid;
begin
  if not public.has_role('super_admin', 'manager', 'billing') then
    raise exception 'Only office staff can give a credit note' using errcode = '42501';
  end if;
  select r.* into v_r from public.replacements r join public.replacement_lines l on l.replacement_id = r.id where l.id = p_line_id;
  if not found then raise exception 'Replacement not found' using errcode = 'P0002'; end if;
  if not public.can_access_brand(v_r.brand_id) then raise exception 'You do not have access to this brand' using errcode = '42501'; end if;
  perform 1 from public.retailers where id = v_r.retailer_id for update;
  select * into v_l from public.replacement_lines where id = p_line_id for update;
  v_wait := v_l.waiting_qty;
  if v_wait <= 0 then raise exception 'This item is not waiting any more' using errcode = 'P0001'; end if;
  select invoice_id into v_inv from public.invoice_lines where id = v_l.invoice_line_id;
  update public.replacement_lines set credited_qty = credited_qty + v_wait where id = p_line_id;   -- first: the guard counts what waits
  -- no condition on the line: the faulty unit is in Damaged goods already
  v_cn := public.create_credit_note(v_inv,
            left(concat_ws(' · ', 'Credit instead of replacement ' || v_r.replacement_no,
              concat_ws(': ', case v_l.item_condition when 'damaged' then 'Damaged' else 'Has a problem' end, v_l.problem)), 500),
            false, jsonb_build_array(jsonb_build_object('invoice_line_id', v_l.invoice_line_id, 'qty', v_wait)));
  update public.replacement_lines set credit_note_id = v_cn where id = p_line_id;
  return v_cn;
end $$;
revoke all on function public.credit_replacement(uuid) from public, anon;
grant execute on function public.credit_replacement(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. What a shop can still return: not what waits for a replacement
-- -----------------------------------------------------------------------------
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
                        where cl.invoice_line_id = il.id and c.status = 'issued'), 0)
             + coalesce((select sum(rl.waiting_qty) from public.replacement_lines rl where rl.invoice_line_id = il.id), 0) as returned,
             exists (select 1 from public.invoice_write_offs w where w.invoice_id = i.id and w.status = 'active') as written_off
        from public.invoices i
        join public.dispatches d on d.invoice_id = i.id and d.status in ('dispatched', 'delivered')
        join public.invoice_lines il on il.invoice_id = i.id
        left join public.products p on p.id = il.product_id
       where i.retailer_id = p_retailer_id and i.status = 'issued' and not i.is_opening
    ) x
   where x.qty > x.returned
$$;

-- -----------------------------------------------------------------------------
-- 7. Everything that came back, replaced items included: one row per item
-- -----------------------------------------------------------------------------
-- A credit note given instead of a waiting replacement is not a second item: its
-- amount shows on the replaced item's row.
create or replace view public.returned_items with (security_invoker = true) as
select cl.id, c.id as credit_note_id, c.credit_note_no, c.return_id, c.note_date, c.created_at, c.created_by, c.reason,
       c.retailer_id, r.shop_name, r.billing_city,
       i.id as invoice_id, i.invoice_no, i.invoice_date, i.brand_id,
       il.product_id, il.product_name, il.sku, il.unit_code,
       cl.qty, cl.line_total,
       coalesce(cl.item_condition, case when c.restock then 'good' else 'not_stocked' end) as condition,
       cl.problem,
       null::uuid as replacement_id, null::text as replacement_no, 0::numeric as given_qty, 0::numeric as waiting_qty
  from public.credit_note_lines cl
  join public.credit_notes c on c.id = cl.credit_note_id and c.status = 'issued'
  join public.invoice_lines il on il.id = cl.invoice_line_id
  join public.invoices i on i.id = c.invoice_id
  join public.retailers r on r.id = c.retailer_id
 where not exists (select 1 from public.replacement_lines x where x.credit_note_id = c.id)
union all
select rl.id, c.id, c.credit_note_no, p.return_id, p.replace_date, p.created_at, p.created_by, p.note,
       p.retailer_id, r.shop_name, r.billing_city,
       i.id, i.invoice_no, i.invoice_date, i.brand_id,
       il.product_id, il.product_name, il.sku, il.unit_code,
       rl.qty, coalesce(cl.line_total, 0)::numeric(14,2), rl.item_condition, rl.problem,
       p.id, p.replacement_no, rl.given_qty, rl.waiting_qty
  from public.replacement_lines rl
  join public.replacements p on p.id = rl.replacement_id
  join public.invoice_lines il on il.id = rl.invoice_line_id
  join public.invoices i on i.id = il.invoice_id
  join public.retailers r on r.id = p.retailer_id
  left join public.credit_notes c on c.id = rl.credit_note_id and c.status = 'issued'
  left join public.credit_note_lines cl on cl.credit_note_id = c.id;

-- -----------------------------------------------------------------------------
-- Owners: every owner-rights function sits inside the fence
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.replacement_guard() owner to app_definer;
alter function public.give_replacement_line(uuid) owner to app_definer;
alter function public.record_return(uuid, jsonb, text, uuid) owner to app_definer;
alter function public.give_replacement(uuid) owner to app_definer;
alter function public.credit_replacement(uuid) owner to app_definer;
revoke create on schema public from app_definer;

-- -----------------------------------------------------------------------------
-- Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0063 check failed: owner-rights function outside the fence';
  end if;
  if (select count(*) from public.returned_items) <> (select count(*) from public.credit_note_lines cl
        join public.credit_notes c on c.id = cl.credit_note_id and c.status = 'issued') then
    raise exception '0063 check failed: a returned item is missing from the list';
  end if;
end $$;
