-- =============================================================================
-- Product costing: bill of materials, packing jobs, transfers with freight,
-- the cost sheet and the distributor price (0064)
--
-- Asked by Jay 15 Dec 2026: "firstly we add product cost, then shipping, then
-- packaging, then warehouse labour, then shipping to Sangamner warehouse, then
-- we can get actual product cost and upon that we can add our margin + gst".
-- His choices: a planning sheet AND actual cost from real records; labour paid
-- per unit packed; Delhi -> Sangamner freight shared by cartons; margin gives
-- the distributor price. Only for a business with the supply chain on; Apex is
-- not touched.
--
--   1. bom_lines: what one finished product is made of besides its packaging
--      (the bare unit, a cable…). Its packaging pieces (0063) are the rest of
--      the bill of materials, with their "used per product".
--   2. product_costing: the planning sheet of a finished product: unit price
--      (currency and rate), shipping/duty per unit, labour per unit, freight to
--      the selling warehouse per unit, and the distributor margin %.
--   3. packing_jobs (+ lines): "packed 500 at Delhi Packing on …". Takes every
--      part of the bill of materials out of the packing warehouse, oldest batch
--      first, at the batch's real cost, adds labour per unit, and makes a
--      finished batch whose cost is split into goods / shipping & duty /
--      packaging / labour (stock_batches.cost_parts).
--   4. stock_transfers (+ lines): batches sent from one warehouse to another
--      (Delhi -> Sangamner), in transit until received. The freight bill is
--      shared by cartons; each received line becomes a new batch at the
--      destination costing the sent batch + its freight per unit. Entering or
--      correcting the freight later re-costs those batches.
--   5. The product's cost price follows its newest packed / transferred batch,
--      so stock value and margins use the actual cost. apply_costing_price sets
--      the distributor price from cost + margin, on request only.
--
-- Super Admin and Manager plan, price, pack and transfer; Warehouse packs,
-- sends and receives transfers, and sees batches and their cost (as it already
-- does); freight amounts, the planning sheet and prices are office only.
--
-- Rollback: supabase/rollback/20261218000064_to_0063_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Batches: cost parts, transfers
-- -----------------------------------------------------------------------------
alter table public.stock_batches drop constraint stock_batches_source_type_check;
alter table public.stock_batches add constraint stock_batches_source_type_check
  check (source_type in ('supply_order', 'opening', 'work_order', 'transfer', 'other'));
alter table public.stock_batches
  add column cost_parts jsonb check (cost_parts is null or jsonb_typeof(cost_parts) = 'object'),
  add column parent_batch_id uuid;
alter table public.stock_batches
  add constraint stock_batches_parent_fkey foreign key (tenant_id, parent_batch_id) references public.stock_batches (tenant_id, id);
comment on column public.stock_batches.cost_parts is 'Unit cost split (INR per unit): goods, import (shipping & duty), packaging, labour, freight. Packed and transferred batches.';
comment on column public.stock_batches.parent_batch_id is 'The batch a transferred batch was sent from.';

-- -----------------------------------------------------------------------------
-- 1. Bill of materials (besides packaging)
-- -----------------------------------------------------------------------------
create table public.bom_lines (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id),
  product_id     uuid not null,
  component_id   uuid not null,
  qty_per_unit   numeric(10,4) not null check (qty_per_unit > 0),
  notes          text check (notes is null or length(notes) <= 500),
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  unique (tenant_id, id),
  unique (product_id, component_id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  foreign key (tenant_id, component_id) references public.products (tenant_id, id),
  check (product_id <> component_id)
);
comment on table public.bom_lines is 'Parts of one finished product other than its packaging pieces (the bare unit, a cable…).';

-- -----------------------------------------------------------------------------
-- 2. Planning sheet
-- -----------------------------------------------------------------------------
create table public.product_costing (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references public.tenants (id),
  product_id            uuid not null,
  plan_currency         char(3) not null default 'CNY' check (plan_currency in ('INR', 'CNY', 'USD')),
  plan_unit_price       numeric(14,4) check (plan_unit_price is null or plan_unit_price >= 0),
  plan_rate             numeric(14,6) check (plan_rate is null or plan_rate > 0),
  plan_import_per_unit  numeric(14,4) check (plan_import_per_unit is null or plan_import_per_unit >= 0),
  labour_per_unit       numeric(12,4) check (labour_per_unit is null or labour_per_unit >= 0),
  plan_freight_per_unit numeric(12,4) check (plan_freight_per_unit is null or plan_freight_per_unit >= 0),
  margin_pct            numeric(6,2) check (margin_pct is null or margin_pct between 0 and 500),
  notes                 text check (notes is null or length(notes) <= 1000),
  updated_by            uuid default auth.uid(),
  updated_at            timestamptz not null default now(),
  unique (tenant_id, id),
  unique (product_id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  check (plan_currency = 'INR' or plan_unit_price is null or plan_rate is not null)
);
comment on column public.product_costing.plan_import_per_unit is 'Planned shipping, duty, port and clearing per unit (INR).';
comment on column public.product_costing.labour_per_unit is 'Packing labour per unit (INR); also the default rate of a packing job.';
comment on column public.product_costing.plan_freight_per_unit is 'Planned freight to the selling warehouse per unit (INR).';
comment on column public.product_costing.margin_pct is 'Our margin on cost for the distributor price.';

-- -----------------------------------------------------------------------------
-- 3. Packing jobs
-- -----------------------------------------------------------------------------
create table public.packing_jobs (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id),
  job_no           text not null,
  product_id       uuid not null,
  warehouse_id     uuid not null,
  packed_on        date not null,
  qty              numeric(12,3) not null check (qty > 0),
  labour_per_unit  numeric(12,4) not null default 0 check (labour_per_unit >= 0),
  batch_id         uuid,
  unit_cost        numeric(14,4) not null default 0,
  cost_parts       jsonb,
  status           text not null default 'done' check (status in ('done', 'cancelled')),
  notes            text check (notes is null or length(notes) <= 1000),
  cancelled_by     uuid,
  cancelled_at     timestamptz,
  cancel_reason    text,
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  unique (tenant_id, job_no),
  unique (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  foreign key (tenant_id, warehouse_id) references public.warehouses (tenant_id, id),
  foreign key (tenant_id, batch_id) references public.stock_batches (tenant_id, id)
);
create index packing_jobs_product_idx on public.packing_jobs (product_id, packed_on desc);

create table public.packing_job_lines (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id),
  job_id        uuid not null,
  component_id  uuid not null,
  role          text not null check (role in ('part', 'packaging')),
  batch_id      uuid,
  qty           numeric(12,3) not null check (qty > 0),
  unit_cost     numeric(14,4) not null check (unit_cost >= 0),
  unique (tenant_id, id),
  foreign key (tenant_id, job_id) references public.packing_jobs (tenant_id, id),
  foreign key (tenant_id, component_id) references public.products (tenant_id, id),
  foreign key (tenant_id, batch_id) references public.stock_batches (tenant_id, id)
);
create index packing_job_lines_job_idx on public.packing_job_lines (job_id);

-- -----------------------------------------------------------------------------
-- 4. Transfers
-- -----------------------------------------------------------------------------
create table public.stock_transfers (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id),
  transfer_no        text not null,
  from_warehouse_id  uuid not null,
  to_warehouse_id    uuid not null,
  status             text not null default 'in_transit' check (status in ('in_transit', 'received', 'cancelled')),
  sent_on            date not null,
  received_on        date,
  transporter        text check (transporter is null or length(transporter) <= 120),
  vehicle_no         text check (vehicle_no is null or length(vehicle_no) <= 40),
  lr_no              text check (lr_no is null or length(lr_no) <= 60),
  freight_inr        numeric(14,2) not null default 0 check (freight_inr >= 0),
  freight_vendor_id  uuid,
  freight_bill_no    text check (freight_bill_no is null or length(freight_bill_no) <= 60),
  notes              text check (notes is null or length(notes) <= 1000),
  cancelled_by       uuid,
  cancelled_at       timestamptz,
  cancel_reason      text,
  created_by         uuid default auth.uid(),
  created_at         timestamptz not null default now(),
  unique (tenant_id, transfer_no),
  unique (tenant_id, id),
  foreign key (tenant_id, from_warehouse_id) references public.warehouses (tenant_id, id),
  foreign key (tenant_id, to_warehouse_id) references public.warehouses (tenant_id, id),
  foreign key (tenant_id, freight_vendor_id) references public.suppliers (tenant_id, id),
  check (from_warehouse_id <> to_warehouse_id)
);
create index stock_transfers_status_idx on public.stock_transfers (tenant_id, status, sent_on desc);
comment on column public.stock_transfers.freight_inr is 'Freight of the whole trip without GST, shared over the lines by cartons.';

create table public.stock_transfer_lines (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id),
  transfer_id    uuid not null,
  line_no        integer not null,
  product_id     uuid not null,
  batch_id       uuid not null,
  qty            numeric(12,3) not null check (qty > 0),
  cartons        numeric(10,2) not null check (cartons > 0),
  received_qty   numeric(12,3) not null default 0 check (received_qty >= 0),
  damaged_qty    numeric(12,3) not null default 0 check (damaged_qty >= 0),
  dest_batch_id  uuid,
  unique (tenant_id, id),
  unique (transfer_id, line_no),
  foreign key (tenant_id, transfer_id) references public.stock_transfers (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  foreign key (tenant_id, batch_id) references public.stock_batches (tenant_id, id),
  foreign key (tenant_id, dest_batch_id) references public.stock_batches (tenant_id, id),
  check (received_qty + damaged_qty <= qty)
);
create index stock_transfer_lines_transfer_idx on public.stock_transfer_lines (transfer_id);

-- -----------------------------------------------------------------------------
-- Tenant stamping, audit, row-level security
--   planning sheet: office only; the rest: office + warehouse
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['bom_lines', 'product_costing', 'packing_jobs', 'packing_job_lines', 'stock_transfers', 'stock_transfer_lines'] loop
    execute format('create trigger aa_tenant_stamp before insert or update of tenant_id on public.%I
                      for each row execute function public.tenant_stamp()', t);
    execute format('create trigger %I after insert or delete or update on public.%I
                      for each row execute function public.audit_row()', t || '_audit', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy definer_tenant_fence on public.%I for all to app_definer
                      using (tenant_id = (select public.current_tenant_id()))
                      with check (tenant_id = (select public.current_tenant_id()))', t);
    if t = 'product_costing' then
      execute format('create policy %I on public.%I for select to authenticated
                        using (tenant_id = (select public.current_tenant_id())
                               and (select public.has_role(''super_admin'', ''manager'')))', t || '_select', t);
    else
      execute format('create policy %I on public.%I for select to authenticated
                        using (tenant_id = (select public.current_tenant_id())
                               and (select public.has_role(''super_admin'', ''manager'', ''warehouse'')))', t || '_select', t);
    end if;
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to app_definer', t);
  end loop;
end $$;

-- Everything one finished product is made of: its parts and its packaging
-- pieces (active, of a project that is not cancelled).
create view public.product_bom with (security_invoker = true) as
select b.product_id, b.component_id, 'part'::text as role, b.qty_per_unit, null::uuid as packaging_item_id
  from public.bom_lines b
union all
select pp.product_id, pi.product_id, 'packaging', pi.qty_per_unit, pi.id
  from public.packaging_items pi
  join public.packaging_projects pp on pp.id = pi.project_id and pp.status <> 'cancelled'
 where pi.status = 'active';
revoke all on public.product_bom from public, anon, authenticated;
grant select on public.product_bom to authenticated;

-- Units of each transfer still on the road.
create view public.stock_in_transit with (security_invoker = true) as
select t.id as transfer_id, t.transfer_no, t.from_warehouse_id, t.to_warehouse_id, t.sent_on,
       l.product_id, l.batch_id, l.qty, b.unit_cost, round(l.qty * b.unit_cost, 2) as value
  from public.stock_transfers t
  join public.stock_transfer_lines l on l.transfer_id = t.id
  join public.stock_batches b on b.id = l.batch_id
 where t.status = 'in_transit';
revoke all on public.stock_in_transit from public, anon, authenticated;
grant select on public.stock_in_transit to authenticated;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create or replace function public.require_supply_floor()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager', 'warehouse') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
end $$;
revoke all on function public.require_supply_floor() from public, anon, authenticated;

create or replace function public.require_supply_desk()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can do this' using errcode = '42501';
  end if;
end $$;
revoke all on function public.require_supply_desk() from public, anon, authenticated;

-- A batch's cost split per unit; a bought batch is goods + shipping & duty.
create or replace function public.batch_cost_parts(p_batch_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(b.cost_parts,
           jsonb_build_object('goods', coalesce(b.goods_cost, b.unit_cost), 'import', coalesce(b.landed_cost, 0),
                              'packaging', 0, 'labour', 0, 'freight', 0))
    from public.stock_batches b where b.id = p_batch_id
$$;
revoke all on function public.batch_cost_parts(uuid) from public, anon, authenticated;

-- The product's cost price follows its newest packed or transferred batch.
create or replace function public.refresh_product_cost(p_product_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_cost numeric;
begin
  select b.unit_cost into v_cost from public.stock_batches b
   where b.product_id = p_product_id and b.source_type in ('work_order', 'transfer')
     and not exists (select 1 from public.packing_jobs j where j.batch_id = b.id and j.status = 'cancelled')
     and not exists (select 1 from public.stock_transfer_lines l join public.stock_transfers t on t.id = l.transfer_id
                      where l.dest_batch_id = b.id and t.status = 'cancelled')
   order by b.received_on desc, b.created_at desc limit 1;
  if v_cost is null then return; end if;
  update public.products
     set purchase_cost = case when purchase_cost_mode = 'inclusive' then round(v_cost * (1 + gst_rate / 100), 2) else round(v_cost, 2) end
   where id = p_product_id;
end $$;
revoke all on function public.refresh_product_cost(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 1–2. Bill of materials and planning sheet
-- -----------------------------------------------------------------------------
-- p_lines: [{"component_id","qty_per_unit","notes"}] (parts only; packaging
-- pieces are kept on the packaging project)
create or replace function public.save_bom(p_product_id uuid, p_lines jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_l jsonb; v_type text; v_comp uuid; v_n integer := 0;
begin
  perform public.require_supply_desk();
  select item_type into v_type from public.products where id = p_product_id;
  if not found then raise exception 'Product not found' using errcode = 'P0002'; end if;
  if v_type is not null then raise exception 'A bill of materials is for a finished product' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_lines) <> 'array' then raise exception 'Bad lines' using errcode = 'P0001'; end if;
  delete from public.bom_lines where product_id = p_product_id;
  for v_l in select * from jsonb_array_elements(p_lines) loop
    v_n := v_n + 1;
    v_comp := (v_l ->> 'component_id')::uuid;
    select item_type into v_type from public.products where id = v_comp and is_active;
    if not found then raise exception 'Line %: choose an active product', v_n using errcode = 'P0001'; end if;
    if v_type is null then raise exception 'Line %: a part cannot be a finished product', v_n using errcode = 'P0001'; end if;
    if exists (select 1 from public.packaging_items pi join public.packaging_projects pp on pp.id = pi.project_id
                where pi.product_id = v_comp and pi.status = 'active' and pp.product_id = p_product_id and pp.status <> 'cancelled') then
      raise exception 'Line %: this is already a packaging piece of the product', v_n using errcode = 'P0001';
    end if;
    if coalesce((v_l ->> 'qty_per_unit')::numeric, 0) <= 0 then
      raise exception 'Line %: enter how many one product uses', v_n using errcode = 'P0001';
    end if;
    insert into public.bom_lines (product_id, component_id, qty_per_unit, notes)
    values (p_product_id, v_comp, round((v_l ->> 'qty_per_unit')::numeric, 4), nullif(trim(v_l ->> 'notes'), ''))
    on conflict (product_id, component_id) do update set qty_per_unit = bom_lines.qty_per_unit + excluded.qty_per_unit;
  end loop;
end $$;
revoke all on function public.save_bom(uuid, jsonb) from public, anon;
grant execute on function public.save_bom(uuid, jsonb) to authenticated;

create or replace function public.save_product_costing(
  p_product_id uuid, p_currency text, p_unit_price numeric, p_rate numeric, p_import_per_unit numeric,
  p_labour_per_unit numeric, p_freight_per_unit numeric, p_margin_pct numeric, p_notes text
) returns void language plpgsql security definer set search_path = public as $$
declare v_type text;
begin
  perform public.require_supply_desk();
  select item_type into v_type from public.products where id = p_product_id;
  if not found then raise exception 'Product not found' using errcode = 'P0002'; end if;
  if v_type is not null then raise exception 'The cost sheet is for a finished product' using errcode = 'P0001'; end if;
  if p_currency not in ('INR', 'CNY', 'USD') then raise exception 'Choose the currency' using errcode = 'P0001'; end if;
  if p_currency <> 'INR' and p_unit_price is not null and coalesce(p_rate, 0) <= 0 then
    raise exception 'Enter the exchange rate' using errcode = 'P0001';
  end if;
  if coalesce(p_unit_price, 0) < 0 or coalesce(p_import_per_unit, 0) < 0 or coalesce(p_labour_per_unit, 0) < 0
     or coalesce(p_freight_per_unit, 0) < 0 then
    raise exception 'Amounts cannot be negative' using errcode = 'P0001';
  end if;
  if p_margin_pct is not null and (p_margin_pct < 0 or p_margin_pct > 500) then
    raise exception 'Margin must be between 0 and 500%%' using errcode = 'P0001';
  end if;
  insert into public.product_costing (product_id, plan_currency, plan_unit_price, plan_rate, plan_import_per_unit,
                                      labour_per_unit, plan_freight_per_unit, margin_pct, notes)
  values (p_product_id, p_currency, round(p_unit_price, 4), case when p_currency = 'INR' then null else round(p_rate, 6) end,
          round(p_import_per_unit, 4), round(p_labour_per_unit, 4), round(p_freight_per_unit, 4), round(p_margin_pct, 2),
          nullif(trim(p_notes), ''))
  on conflict (product_id) do update
     set plan_currency = excluded.plan_currency, plan_unit_price = excluded.plan_unit_price, plan_rate = excluded.plan_rate,
         plan_import_per_unit = excluded.plan_import_per_unit, labour_per_unit = excluded.labour_per_unit,
         plan_freight_per_unit = excluded.plan_freight_per_unit, margin_pct = excluded.margin_pct, notes = excluded.notes,
         updated_by = auth.uid(), updated_at = now();
end $$;
revoke all on function public.save_product_costing(uuid, text, numeric, numeric, numeric, numeric, numeric, numeric, text) from public, anon;
grant execute on function public.save_product_costing(uuid, text, numeric, numeric, numeric, numeric, numeric, numeric, text) to authenticated;

-- Sets the distributor price to cost + margin (cost without GST; the price is
-- written in the product's own price mode). Only when asked.
create or replace function public.apply_costing_price(p_product_id uuid, p_cost numeric, p_margin_pct numeric)
returns numeric language plpgsql security definer set search_path = public as $$
declare v_p public.products%rowtype; v_price numeric;
begin
  perform public.require_supply_desk();
  select * into v_p from public.products where id = p_product_id for update;
  if not found then raise exception 'Product not found' using errcode = 'P0002'; end if;
  if v_p.item_type is not null then raise exception 'Only a finished product has a selling price' using errcode = 'P0001'; end if;
  if coalesce(p_cost, 0) <= 0 then raise exception 'There is no cost yet to price from' using errcode = 'P0001'; end if;
  if p_margin_pct is null or p_margin_pct < 0 or p_margin_pct > 500 then raise exception 'Enter the margin' using errcode = 'P0001'; end if;
  v_price := round(p_cost * (1 + p_margin_pct / 100), 2);
  update public.products
     set distributor_price = case when distributor_price_mode = 'inclusive' then round(v_price * (1 + gst_rate / 100), 2) else v_price end
   where id = p_product_id;
  return v_price;
end $$;
revoke all on function public.apply_costing_price(uuid, numeric, numeric) from public, anon;
grant execute on function public.apply_costing_price(uuid, numeric, numeric) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Packing jobs
-- -----------------------------------------------------------------------------
-- Takes p_qty of one product out of a warehouse, oldest batch first (stock with
-- no batch last, at the product's cost price), records the lines and returns
-- the cost parts taken (INR totals).
create or replace function public.packing_take(p_job_id uuid, p_job_no text, p_component_id uuid, p_role text,
                                               p_warehouse_id uuid, p_qty numeric, p_date date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_left  numeric := p_qty;
  v_take  numeric;
  v_cost  numeric;
  v_parts jsonb;
  v_sum   jsonb := jsonb_build_object('goods', 0, 'import', 0, 'packaging', 0);
  v_b     record;
  v_name  text;
  v_have  numeric;
begin
  select name into v_name from public.products where id = p_component_id;
  select coalesce(sum(qty), 0) into v_have from public.stock_movements where product_id = p_component_id and warehouse_id = p_warehouse_id;
  if v_have < p_qty then
    raise exception 'Not enough % in this warehouse: % there, % needed', v_name, trim_scale(v_have), trim_scale(p_qty)
      using errcode = 'P0001', hint = 'SHORT';
  end if;
  for v_b in
    select sm.batch_id, sum(sm.qty) as avail
      from public.stock_movements sm
      left join public.stock_batches b on b.id = sm.batch_id
     where sm.product_id = p_component_id and sm.warehouse_id = p_warehouse_id
     group by sm.batch_id, b.received_on, b.created_at
    having sum(sm.qty) > 0
     order by (sm.batch_id is null), b.received_on, b.created_at
  loop
    exit when v_left <= 0;
    v_take := least(v_left, v_b.avail);
    if v_b.batch_id is null then
      select case when purchase_cost_mode = 'inclusive' then round(purchase_cost / (1 + gst_rate / 100), 4) else purchase_cost end
        into v_cost from public.products where id = p_component_id;
      v_parts := jsonb_build_object('goods', v_cost, 'import', 0);
    else
      select unit_cost into v_cost from public.stock_batches where id = v_b.batch_id;
      v_parts := public.batch_cost_parts(v_b.batch_id);
    end if;
    insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type, reference_id,
                                        reference_no, reason, batch_id, movement_date, created_by)
    values (p_component_id, p_warehouse_id, 'stock_out', -v_take, v_cost, 'packing_job', p_job_id, p_job_no,
            'Used in packing ' || p_job_no, v_b.batch_id, p_date, auth.uid());
    insert into public.packing_job_lines (job_id, component_id, role, batch_id, qty, unit_cost)
    values (p_job_id, p_component_id, p_role, v_b.batch_id, v_take, v_cost);
    if p_role = 'packaging' then
      v_sum := jsonb_set(v_sum, '{packaging}', to_jsonb((v_sum ->> 'packaging')::numeric + v_take * v_cost));
    else
      v_sum := jsonb_set(v_sum, '{goods}', to_jsonb((v_sum ->> 'goods')::numeric + v_take * coalesce((v_parts ->> 'goods')::numeric, v_cost)
                                                  + v_take * (coalesce((v_parts ->> 'packaging')::numeric, 0) + coalesce((v_parts ->> 'labour')::numeric, 0)
                                                              + coalesce((v_parts ->> 'freight')::numeric, 0))));
      v_sum := jsonb_set(v_sum, '{import}', to_jsonb((v_sum ->> 'import')::numeric + v_take * coalesce((v_parts ->> 'import')::numeric, 0)));
    end if;
    v_left := v_left - v_take;
  end loop;
  return v_sum;
end $$;
revoke all on function public.packing_take(uuid, text, uuid, text, uuid, numeric, date) from public, anon, authenticated;

create or replace function public.record_packing(
  p_product_id uuid, p_warehouse_id uuid, p_packed_on date, p_qty numeric, p_labour_per_unit numeric, p_notes text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id     uuid;
  v_no     text;
  v_p      public.products%rowtype;
  v_wh     public.warehouses%rowtype;
  v_qty    numeric := round(p_qty, 3);
  v_date   date := coalesce(p_packed_on, (now() at time zone 'Asia/Kolkata')::date);
  v_rate   numeric;
  v_line   record;
  v_part   jsonb;
  v_goods  numeric := 0;
  v_import numeric := 0;
  v_pack   numeric := 0;
  v_unit   numeric;
  v_parts  jsonb;
  v_batch  uuid;
  v_short  text;
begin
  perform public.require_supply_floor();
  select * into v_p from public.products where id = p_product_id;
  if not found then raise exception 'Product not found' using errcode = 'P0002'; end if;
  if v_p.item_type is not null then raise exception 'Choose the finished product that was packed' using errcode = 'P0001'; end if;
  select * into v_wh from public.warehouses where id = p_warehouse_id and is_active;
  if not found or v_wh.purpose is distinct from 'production' then
    raise exception 'Choose the packing / production warehouse where it was packed' using errcode = 'P0001';
  end if;
  if v_qty <= 0 then raise exception 'Enter how many were packed' using errcode = 'P0001'; end if;
  if v_date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date cannot be in the future' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.product_bom where product_id = p_product_id) then
    raise exception 'Set up what this product is made of first (its parts and packaging)' using errcode = 'P0001', hint = 'NO_BOM';
  end if;
  v_rate := coalesce(p_labour_per_unit, (select labour_per_unit from public.product_costing where product_id = p_product_id), 0);
  if v_rate < 0 then raise exception 'Labour cannot be negative' using errcode = 'P0001'; end if;

  -- Two packings, or a packing and a transfer, of the same parts at once: the
  -- second waits here, so each counts the stock the other left.
  perform 1 from public.products where id in (select component_id from public.product_bom where product_id = p_product_id)
   order by id for update;

  -- Everything that is short, at once.
  select string_agg(format('%s: %s there, %s needed', p.name, trim_scale(coalesce(h.have, 0)), trim_scale(round(v_qty * b.qty_per_unit, 3))), '; ' order by p.name)
    into v_short
    from public.product_bom b
    join public.products p on p.id = b.component_id
    left join lateral (select sum(sm.qty) as have from public.stock_movements sm
                        where sm.product_id = b.component_id and sm.warehouse_id = p_warehouse_id) h on true
   where b.product_id = p_product_id and coalesce(h.have, 0) < round(v_qty * b.qty_per_unit, 3);
  if v_short is not null then
    raise exception 'Not enough in % for %: %', v_wh.name, trim_scale(v_qty), v_short using errcode = 'P0001', hint = 'SHORT';
  end if;

  v_no := public.next_document_number('PCK', v_date);
  insert into public.packing_jobs (job_no, product_id, warehouse_id, packed_on, qty, labour_per_unit, notes)
  values (v_no, p_product_id, p_warehouse_id, v_date, v_qty, round(v_rate, 4), nullif(trim(p_notes), ''))
  returning id into v_id;

  for v_line in select component_id, role, qty_per_unit from public.product_bom where product_id = p_product_id order by role, component_id loop
    v_part := public.packing_take(v_id, v_no, v_line.component_id, v_line.role, p_warehouse_id, round(v_qty * v_line.qty_per_unit, 3), v_date);
    v_goods := v_goods + (v_part ->> 'goods')::numeric;
    v_import := v_import + (v_part ->> 'import')::numeric;
    v_pack := v_pack + (v_part ->> 'packaging')::numeric;
  end loop;

  v_parts := jsonb_build_object('goods', round(v_goods / v_qty, 4), 'import', round(v_import / v_qty, 4),
                                'packaging', round(v_pack / v_qty, 4), 'labour', round(v_rate, 4), 'freight', 0);
  v_unit := round((v_goods + v_import + v_pack) / v_qty + v_rate, 4);

  insert into public.stock_batches (batch_no, product_id, source_type, source_id, unit_cost, cost_status, received_on, cost_parts)
  values (public.next_document_number('LOT', v_date), p_product_id, 'work_order', v_id, v_unit, 'actual', v_date, v_parts)
  returning id into v_batch;
  insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type, reference_id,
                                      reference_no, reason, batch_id, movement_date, created_by)
  values (p_product_id, p_warehouse_id, 'stock_in', v_qty, v_unit, 'packing_job', v_id, v_no,
          'Packed · ' || v_no, v_batch, v_date, auth.uid());
  update public.packing_jobs set batch_id = v_batch, unit_cost = v_unit, cost_parts = v_parts where id = v_id;
  perform public.refresh_product_cost(p_product_id);
  return v_id;
end $$;
revoke all on function public.record_packing(uuid, uuid, date, numeric, numeric, text) from public, anon;
grant execute on function public.record_packing(uuid, uuid, date, numeric, numeric, text) to authenticated;

-- Undo a packing job while every packed unit is still where it was packed.
create or replace function public.cancel_packing(p_job_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_j public.packing_jobs%rowtype; v_l record; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform public.require_supply_floor();
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Write why it is cancelled' using errcode = 'P0001'; end if;
  select * into v_j from public.packing_jobs where id = p_job_id for update;
  if not found then raise exception 'Packing job not found' using errcode = 'P0002'; end if;
  if v_j.status <> 'done' then raise exception 'Already cancelled' using errcode = 'P0001'; end if;
  if exists (select 1 from public.stock_movements where batch_id = v_j.batch_id and not (reference_type = 'packing_job' and reference_id = p_job_id)) then
    raise exception 'Packed units have already moved or been sold: it can no longer be cancelled' using errcode = 'P0001', hint = 'MOVED';
  end if;
  insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type, reference_id,
                                      reference_no, reason, batch_id, movement_date, created_by)
  values (v_j.product_id, v_j.warehouse_id, 'stock_out', -v_j.qty, v_j.unit_cost, 'packing_job', p_job_id, v_j.job_no,
          'Packing cancelled · ' || v_j.job_no, v_j.batch_id, v_today, auth.uid());
  for v_l in select * from public.packing_job_lines where job_id = p_job_id loop
    insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type, reference_id,
                                        reference_no, reason, batch_id, movement_date, created_by)
    values (v_l.component_id, v_j.warehouse_id, 'stock_in', v_l.qty, v_l.unit_cost, 'packing_job', p_job_id, v_j.job_no,
            'Packing cancelled · ' || v_j.job_no, v_l.batch_id, v_today, auth.uid());
  end loop;
  update public.packing_jobs set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = trim(p_reason)
   where id = p_job_id;
  perform public.refresh_product_cost(v_j.product_id);
end $$;
revoke all on function public.cancel_packing(uuid, text) from public, anon;
grant execute on function public.cancel_packing(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Transfers
-- -----------------------------------------------------------------------------
-- p_lines: [{"batch_id","qty","cartons"}]
create or replace function public.send_transfer(
  p_from uuid, p_to uuid, p_sent_on date, p_transporter text, p_vehicle text, p_lr_no text, p_notes text, p_lines jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id    uuid;
  v_no    text;
  v_date  date := coalesce(p_sent_on, (now() at time zone 'Asia/Kolkata')::date);
  v_from  public.warehouses%rowtype;
  v_to    public.warehouses%rowtype;
  v_l     jsonb;
  v_n     integer := 0;
  v_b     public.stock_batches%rowtype;
  v_qty   numeric;
  v_ctn   numeric;
  v_avail numeric;
begin
  perform public.require_supply_floor();
  select * into v_from from public.warehouses where id = p_from and is_active;
  if not found then raise exception 'Choose where it is sent from' using errcode = 'P0001'; end if;
  select * into v_to from public.warehouses where id = p_to and is_active;
  if not found then raise exception 'Choose where it goes' using errcode = 'P0001'; end if;
  if p_from = p_to then raise exception 'Choose two different warehouses' using errcode = 'P0001'; end if;
  if v_date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date cannot be in the future' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add what is sent' using errcode = 'P0001'; end if;

  -- The same batch sent twice at once, or sent while it is packed: one waits.
  perform 1 from public.products
   where id in (select b.product_id from public.stock_batches b
                 where b.id in (select (x ->> 'batch_id')::uuid from jsonb_array_elements(p_lines) x))
   order by id for update;

  v_no := public.next_document_number('TRF', v_date);
  insert into public.stock_transfers (transfer_no, from_warehouse_id, to_warehouse_id, sent_on, transporter, vehicle_no, lr_no, notes)
  values (v_no, p_from, p_to, v_date, nullif(trim(p_transporter), ''), nullif(trim(p_vehicle), ''), nullif(trim(p_lr_no), ''), nullif(trim(p_notes), ''))
  returning id into v_id;

  for v_l in select * from jsonb_array_elements(p_lines) loop
    v_n := v_n + 1;
    select * into v_b from public.stock_batches where id = (v_l ->> 'batch_id')::uuid;
    if not found then raise exception 'Line %: choose a batch', v_n using errcode = 'P0001'; end if;
    v_qty := round(coalesce((v_l ->> 'qty')::numeric, 0), 3);
    v_ctn := round(coalesce((v_l ->> 'cartons')::numeric, 0), 2);
    if v_qty <= 0 then raise exception 'Line %: enter the quantity', v_n using errcode = 'P0001'; end if;
    if v_ctn <= 0 then raise exception 'Line %: enter the number of cartons (freight is shared by cartons)', v_n using errcode = 'P0001', hint = 'CARTONS'; end if;
    select coalesce(sum(qty), 0) into v_avail from public.stock_movements where batch_id = v_b.id and warehouse_id = p_from;
    if v_avail < v_qty then
      raise exception 'Line %: only % of batch % in this warehouse', v_n, trim_scale(v_avail), v_b.batch_no using errcode = 'P0001', hint = 'SHORT';
    end if;
    insert into public.stock_transfer_lines (transfer_id, line_no, product_id, batch_id, qty, cartons)
    values (v_id, v_n, v_b.product_id, v_b.id, v_qty, v_ctn);
    insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type, reference_id,
                                        reference_no, reason, batch_id, transfer_group, movement_date, created_by)
    values (v_b.product_id, p_from, 'transfer_out', -v_qty, v_b.unit_cost, 'stock_transfer', v_id, v_no,
            'Sent to ' || v_to.name || ' · ' || v_no, v_b.id, v_id, v_date, auth.uid());
  end loop;
  return v_id;
end $$;
revoke all on function public.send_transfer(uuid, uuid, date, text, text, text, text, jsonb) from public, anon;
grant execute on function public.send_transfer(uuid, uuid, date, text, text, text, text, jsonb) to authenticated;

-- Freight per unit of each line: the trip's freight shared by cartons, over the
-- units sent on the line. Re-costs the batches already received.
create or replace function public.transfer_recost(p_transfer_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_t public.stock_transfers%rowtype; v_ctn numeric; v_l record; v_fr numeric; v_parts jsonb; v_src numeric;
begin
  select * into v_t from public.stock_transfers where id = p_transfer_id;
  select sum(cartons) into v_ctn from public.stock_transfer_lines where transfer_id = p_transfer_id;
  for v_l in select * from public.stock_transfer_lines where transfer_id = p_transfer_id and dest_batch_id is not null loop
    v_fr := case when coalesce(v_ctn, 0) > 0 then round(v_t.freight_inr * v_l.cartons / v_ctn / v_l.qty, 4) else 0 end;
    select unit_cost into v_src from public.stock_batches where id = v_l.batch_id;
    v_parts := public.batch_cost_parts(v_l.batch_id);
    v_parts := jsonb_set(v_parts, '{freight}', to_jsonb(coalesce((v_parts ->> 'freight')::numeric, 0) + v_fr));
    update public.stock_batches set unit_cost = round(v_src + v_fr, 4), cost_parts = v_parts where id = v_l.dest_batch_id;
    perform public.refresh_product_cost(v_l.product_id);
  end loop;
end $$;
revoke all on function public.transfer_recost(uuid) from public, anon, authenticated;

-- p_lines: [{"line_id","received","damaged"}]; what is neither is short.
create or replace function public.receive_transfer(p_transfer_id uuid, p_received_on date, p_lines jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_t     public.stock_transfers%rowtype;
  v_date  date := coalesce(p_received_on, (now() at time zone 'Asia/Kolkata')::date);
  v_l     public.stock_transfer_lines%rowtype;
  v_j     jsonb;
  v_recv  numeric;
  v_dmg   numeric;
  v_b     public.stock_batches%rowtype;
  v_new   uuid;
  v_rej   uuid;
begin
  perform public.require_supply_floor();
  select * into v_t from public.stock_transfers where id = p_transfer_id for update;
  if not found then raise exception 'Transfer not found' using errcode = 'P0002'; end if;
  if v_t.status <> 'in_transit' then raise exception 'This transfer is not on the way' using errcode = 'P0001'; end if;
  if v_date < v_t.sent_on then raise exception 'It cannot arrive before it was sent' using errcode = 'P0001'; end if;
  if v_date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date cannot be in the future' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_lines) <> 'array' then raise exception 'Enter what arrived' using errcode = 'P0001'; end if;

  for v_l in select * from public.stock_transfer_lines where transfer_id = p_transfer_id order by line_no for update loop
    select j into v_j from jsonb_array_elements(p_lines) j where (j ->> 'line_id')::uuid = v_l.id;
    v_recv := round(coalesce((v_j ->> 'received')::numeric, v_l.qty), 3);
    v_dmg := round(coalesce((v_j ->> 'damaged')::numeric, 0), 3);
    if v_recv < 0 or v_dmg < 0 then raise exception 'Line %: quantities cannot be negative', v_l.line_no using errcode = 'P0001'; end if;
    if v_recv + v_dmg > v_l.qty then
      raise exception 'Line %: more than was sent (%)', v_l.line_no, trim_scale(v_l.qty) using errcode = 'P0001';
    end if;
    select * into v_b from public.stock_batches where id = v_l.batch_id;
    if v_recv + v_dmg > 0 then
      insert into public.stock_batches (batch_no, product_id, source_type, source_id, supplier_id, unit_cost, cost_status,
                                        received_on, cost_parts, parent_batch_id, shipment_id, goods_cost, landed_cost)
      values (public.next_document_number('LOT', v_date), v_l.product_id, 'transfer', p_transfer_id, v_b.supplier_id,
              v_b.unit_cost, v_b.cost_status, v_date, public.batch_cost_parts(v_b.id), v_b.id, null, null, null)
      returning id into v_new;
      if v_recv > 0 then
        insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type, reference_id,
                                            reference_no, reason, batch_id, transfer_group, movement_date, created_by)
        values (v_l.product_id, v_t.to_warehouse_id, 'transfer_in', v_recv, v_b.unit_cost, 'stock_transfer', p_transfer_id,
                v_t.transfer_no, 'Received · ' || v_t.transfer_no, v_new, p_transfer_id, v_date, auth.uid());
      end if;
      if v_dmg > 0 then
        v_rej := public.site_rejected_warehouse(v_t.to_warehouse_id);
        if v_rej is null then
          raise exception 'Add a Rejected warehouse for the receiving site first, to hold damaged units' using errcode = 'P0001', hint = 'NO_REJECTED';
        end if;
        insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type, reference_id,
                                            reference_no, reason, batch_id, transfer_group, movement_date, created_by)
        values (v_l.product_id, v_rej, 'transfer_in', v_dmg, v_b.unit_cost, 'stock_transfer', p_transfer_id,
                v_t.transfer_no, 'Damaged in transit · ' || v_t.transfer_no, v_new, p_transfer_id, v_date, auth.uid());
      end if;
    end if;
    update public.stock_transfer_lines set received_qty = v_recv, damaged_qty = v_dmg, dest_batch_id = v_new where id = v_l.id;
    v_new := null;
  end loop;
  update public.stock_transfers set status = 'received', received_on = v_date where id = p_transfer_id;
  perform public.transfer_recost(p_transfer_id);
end $$;
revoke all on function public.receive_transfer(uuid, date, jsonb) from public, anon;
grant execute on function public.receive_transfer(uuid, date, jsonb) to authenticated;

create or replace function public.set_transfer_freight(p_transfer_id uuid, p_amount numeric, p_vendor_id uuid, p_bill_no text)
returns void language plpgsql security definer set search_path = public as $$
declare v_t public.stock_transfers%rowtype;
begin
  perform public.require_supply_desk();
  select * into v_t from public.stock_transfers where id = p_transfer_id for update;
  if not found then raise exception 'Transfer not found' using errcode = 'P0002'; end if;
  if v_t.status = 'cancelled' then raise exception 'This transfer is cancelled' using errcode = 'P0001'; end if;
  if coalesce(p_amount, -1) < 0 then raise exception 'Enter the freight amount' using errcode = 'P0001'; end if;
  if p_vendor_id is not null and not exists (select 1 from public.suppliers where id = p_vendor_id) then
    raise exception 'Transporter not found' using errcode = 'P0001';
  end if;
  update public.stock_transfers
     set freight_inr = round(p_amount, 2), freight_vendor_id = p_vendor_id, freight_bill_no = nullif(trim(p_bill_no), '')
   where id = p_transfer_id;
  perform public.transfer_recost(p_transfer_id);
end $$;
revoke all on function public.set_transfer_freight(uuid, numeric, uuid, text) from public, anon;
grant execute on function public.set_transfer_freight(uuid, numeric, uuid, text) to authenticated;

-- A transfer still on the way can be called back: the units return to where
-- they were sent from.
create or replace function public.cancel_transfer(p_transfer_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_t public.stock_transfers%rowtype; v_l record; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform public.require_supply_floor();
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Write why it is cancelled' using errcode = 'P0001'; end if;
  select * into v_t from public.stock_transfers where id = p_transfer_id for update;
  if not found then raise exception 'Transfer not found' using errcode = 'P0002'; end if;
  if v_t.status <> 'in_transit' then raise exception 'Only a transfer still on the way can be cancelled' using errcode = 'P0001'; end if;
  for v_l in select l.*, b.unit_cost from public.stock_transfer_lines l join public.stock_batches b on b.id = l.batch_id
              where l.transfer_id = p_transfer_id loop
    insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type, reference_id,
                                        reference_no, reason, batch_id, transfer_group, movement_date, created_by)
    values (v_l.product_id, v_t.from_warehouse_id, 'transfer_in', v_l.qty, v_l.unit_cost, 'stock_transfer', p_transfer_id,
            v_t.transfer_no, 'Transfer cancelled · ' || v_t.transfer_no, v_l.batch_id, p_transfer_id, v_today, auth.uid());
  end loop;
  update public.stock_transfers set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = trim(p_reason)
   where id = p_transfer_id;
end $$;
revoke all on function public.cancel_transfer(uuid, text) from public, anon;
grant execute on function public.cancel_transfer(uuid, text) to authenticated;

-- batch_stock with the cost split (packed and transferred batches).
create or replace view public.batch_stock with (security_invoker = true) as
select b.id as batch_id, b.batch_no, b.product_id, p.name as product_name, p.sku, p.item_type,
       b.source_type, b.source_id, b.supplier_id, b.unit_cost, b.cost_status, b.received_on,
       sm.warehouse_id, w.name as warehouse_name, w.purpose, w.site,
       sum(sm.qty) as qty,
       b.goods_cost, b.landed_cost, b.shipment_id, s.shipment_no,
       b.cost_parts, b.parent_batch_id
  from public.stock_batches b
  join public.products p on p.id = b.product_id
  join public.stock_movements sm on sm.batch_id = b.id
  join public.warehouses w on w.id = sm.warehouse_id
  left join public.shipments s on s.id = b.shipment_id
 group by b.id, p.id, sm.warehouse_id, w.id, s.id;

-- -----------------------------------------------------------------------------
-- 6. Expenses that are part of product cost (Jay, 18 Dec: labour and freight
--    are paid through Expenses). Packing labour and freight between warehouses
--    are already inside the cost of the packed / transferred units, so profit
--    leaves them out of the expenses; they are compared with what went into
--    cost instead. add_cost_expense_categories() makes the two categories
--    (Packing labour, Freight between warehouses) when asked.
-- -----------------------------------------------------------------------------
alter table public.expense_categories add column in_product_cost boolean not null default false;
comment on column public.expense_categories.in_product_cost is
  'Paid for something already counted in product cost (packing labour, freight between warehouses): left out of profit to avoid counting it twice.';

create or replace function public.add_cost_expense_categories()
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer := 0; v record;
begin
  perform public.require_supply_desk();
  for v in select * from (values ('packing_labour', 'Packing labour', 900), ('transfer_freight', 'Freight between warehouses', 901)) as x(code, name, ord) loop
    update public.expense_categories set in_product_cost = true, is_active = true
     where lower(trim(name)) = lower(v.name) and not in_product_cost;
    if not exists (select 1 from public.expense_categories where lower(trim(name)) = lower(v.name)) then
      insert into public.expense_categories (code, name, receipt_required, route_required, approval_required, auto_approve_limit, is_active, sort_order, in_product_cost)
      values (v.code, v.name, true, false, true, 0, true, v.ord, true);
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;
revoke all on function public.add_cost_expense_categories() from public, anon;
grant execute on function public.add_cost_expense_categories() to authenticated;

-- -----------------------------------------------------------------------------
-- Owners: every owner-rights function sits inside the fence
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.require_supply_floor() owner to app_definer;
alter function public.require_supply_desk() owner to app_definer;
alter function public.batch_cost_parts(uuid) owner to app_definer;
alter function public.refresh_product_cost(uuid) owner to app_definer;
alter function public.save_bom(uuid, jsonb) owner to app_definer;
alter function public.save_product_costing(uuid, text, numeric, numeric, numeric, numeric, numeric, numeric, text) owner to app_definer;
alter function public.apply_costing_price(uuid, numeric, numeric) owner to app_definer;
alter function public.packing_take(uuid, text, uuid, text, uuid, numeric, date) owner to app_definer;
alter function public.record_packing(uuid, uuid, date, numeric, numeric, text) owner to app_definer;
alter function public.cancel_packing(uuid, text) owner to app_definer;
alter function public.send_transfer(uuid, uuid, date, text, text, text, text, jsonb) owner to app_definer;
alter function public.transfer_recost(uuid) owner to app_definer;
alter function public.receive_transfer(uuid, date, jsonb) owner to app_definer;
alter function public.set_transfer_freight(uuid, numeric, uuid, text) owner to app_definer;
alter function public.cancel_transfer(uuid, text) owner to app_definer;
alter function public.add_cost_expense_categories() owner to app_definer;
revoke create on schema public from app_definer;

-- -----------------------------------------------------------------------------
-- Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0064 check failed: owner-rights function outside the fence';
  end if;
  if exists (select 1 from public.stock_batches where source_type = 'transfer' or cost_parts is not null) then
    raise exception '0064 check failed: existing batches must be untouched';
  end if;
  if exists (select 1 from public.expense_categories where in_product_cost) then
    raise exception '0064 check failed: no existing category is part of product cost';
  end if;
end $$;
