-- =============================================================================
-- Supply chain, step 2: shipments and landed cost (0057)
--
-- Planned in step 1 (CONQRETE supply chain brief, 12 Dec 2026). Only for a
-- business with the supply chain switched on; every other business, Apex
-- included, keeps working exactly as today.
--
--   1. shipments: one container / airway bill / courier parcel. Holds lines of
--      one or more purchase orders (part of a line may go on another shipment),
--      B/L or AWB, container, ports, ETD / ETA and the Bill of Entry. Moves
--      planned -> in transit -> at port -> customs cleared -> delivered
--      (steps can be skipped forward, e.g. air or courier).
--   2. shipment_lines: what is on the shipment, with the packing list's weight
--      (kg) and volume (CBM) per line.
--   3. shipment_costs: freight, insurance, customs duty, social welfare
--      surcharge, port, clearing agent (CHA), transport and other costs, in
--      INR / RMB / USD, without GST. Each is spread over the lines by value,
--      quantity, weight or volume. IGST paid at import is recorded but not
--      spread: it is recoverable as input credit, so it is not a cost.
--   4. Landed cost per unit = goods (PO price x the PO's frozen rate) + the
--      line's share of the costs / units on the shipment. Goods received
--      against the shipment make batches that carry it; whenever costs change
--      the batches are re-costed (estimated). "Costs final" marks them actual
--      and locks the costs (a Super Admin can reopen).
--   5. Stock value: a batch's movements are valued at the batch's current cost
--      (inventory_valuation). Movements without a batch, i.e. all of Apex's,
--      are valued exactly as before.
--
-- Rollback: supabase/rollback/20261214000057_to_0056_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1–3. Tables
-- -----------------------------------------------------------------------------
create table public.shipments (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id),
  shipment_no       text not null,
  mode              text not null default 'sea' check (mode in ('sea', 'air', 'courier', 'road')),
  status            text not null default 'planned' check (status in
                      ('planned', 'in_transit', 'at_port', 'cleared', 'delivered', 'cancelled')),
  forwarder_id      uuid,
  bl_no             text,
  container_no      text,
  origin_port       text,
  destination_port  text,
  etd               date,
  eta               date,
  shipped_on        date,
  arrived_on        date,
  cleared_on        date,
  delivered_on      date,
  boe_no            text,
  boe_date          date,
  notes             text,
  costs_final       boolean not null default false,
  finalized_by      uuid,
  finalized_at      timestamptz,
  cancelled_by      uuid,
  cancelled_at      timestamptz,
  cancel_reason     text,
  created_by        uuid default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tenant_id, shipment_no),
  unique (tenant_id, id),
  foreign key (tenant_id, forwarder_id) references public.suppliers (tenant_id, id)
);
create index shipments_status_idx on public.shipments (tenant_id, status, created_at desc);
create trigger shipments_updated_at before update on public.shipments
  for each row execute function public.set_updated_at();
comment on table public.shipments is 'One container, airway bill or courier parcel carrying lines of one or more supply purchase orders.';

create table public.shipment_lines (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id),
  shipment_id    uuid not null,
  order_line_id  uuid not null,
  qty            numeric(12,3) not null check (qty > 0),
  weight_kg      numeric(12,3) check (weight_kg is null or weight_kg >= 0),
  volume_cbm     numeric(12,4) check (volume_cbm is null or volume_cbm >= 0),
  unique (tenant_id, id),
  unique (shipment_id, order_line_id),
  foreign key (tenant_id, shipment_id) references public.shipments (tenant_id, id) on delete cascade,
  foreign key (tenant_id, order_line_id) references public.supply_order_lines (tenant_id, id)
);
create index shipment_lines_order_line_idx on public.shipment_lines (order_line_id);

create table public.shipment_costs (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id),
  shipment_id    uuid not null,
  cost_type      text not null check (cost_type in
                   ('freight', 'insurance', 'customs_duty', 'sws', 'import_igst', 'port', 'cha', 'transport', 'other')),
  vendor_id      uuid,
  bill_no        text,
  bill_date      date,
  currency       char(3) not null default 'INR' check (currency in ('INR', 'CNY', 'USD')),
  amount_fc      numeric(16,2) not null check (amount_fc >= 0),
  exchange_rate  numeric(14,6) check (exchange_rate is null or exchange_rate > 0),
  amount_inr     numeric(16,2) not null check (amount_inr >= 0),
  basis          text check (basis is null or basis in ('value', 'qty', 'weight', 'volume')),
  is_estimate    boolean not null default true,
  notes          text,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, shipment_id) references public.shipments (tenant_id, id) on delete cascade,
  foreign key (tenant_id, vendor_id) references public.suppliers (tenant_id, id),
  check (currency = 'INR' or exchange_rate is not null),
  check ((cost_type = 'import_igst') = (basis is null))
);
create index shipment_costs_shipment_idx on public.shipment_costs (shipment_id);
create trigger shipment_costs_updated_at before update on public.shipment_costs
  for each row execute function public.set_updated_at();
comment on column public.shipment_costs.basis is 'How the cost is spread over the lines. NULL only for import IGST, which is recoverable and not spread.';

create table public.shipment_events (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id),
  shipment_id  uuid not null,
  status       text not null,
  note         text,
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, shipment_id) references public.shipments (tenant_id, id) on delete cascade
);
create index shipment_events_shipment_idx on public.shipment_events (shipment_id, created_at);

-- Goods received against a shipment, and the batch's cost split.
alter table public.goods_receipts add column shipment_id uuid;
alter table public.goods_receipts
  add constraint goods_receipts_shipment_fkey foreign key (tenant_id, shipment_id) references public.shipments (tenant_id, id);
create index goods_receipts_shipment_idx on public.goods_receipts (shipment_id) where shipment_id is not null;

alter table public.stock_batches
  add column shipment_id uuid,
  add column goods_cost  numeric(14,4) check (goods_cost is null or goods_cost >= 0),
  add column landed_cost numeric(14,4) check (landed_cost is null or landed_cost >= 0);
alter table public.stock_batches
  add constraint stock_batches_shipment_fkey foreign key (tenant_id, shipment_id) references public.shipments (tenant_id, id);
comment on column public.stock_batches.goods_cost is 'Goods part of unit_cost (PO price x rate). NULL = unit_cost is all goods (no shipment).';
comment on column public.stock_batches.landed_cost is 'Shipment costs per unit included in unit_cost (freight, duty, port, CHA, transport...).';

-- -----------------------------------------------------------------------------
-- Tenant stamping, audit, row-level security (as for step 1)
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['shipments', 'shipment_lines', 'shipment_costs', 'shipment_events'] loop
    execute format('create trigger aa_tenant_stamp before insert or update of tenant_id on public.%I
                      for each row execute function public.tenant_stamp()', t);
    execute format('create trigger %I after insert or delete or update on public.%I
                      for each row execute function public.audit_row()', t || '_audit', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy definer_tenant_fence on public.%I for all to app_definer
                      using (tenant_id = (select public.current_tenant_id()))
                      with check (tenant_id = (select public.current_tenant_id()))', t);
    execute format('create policy %I on public.%I for select to authenticated
                      using (tenant_id = (select public.current_tenant_id())
                             and (select public.has_role(''super_admin'', ''manager'', ''warehouse'')))', t || '_select', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to app_definer', t);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- 4. Landed cost
-- -----------------------------------------------------------------------------
-- Per shipment line: goods value at the PO's frozen rate, each spread cost's
-- share and the landed cost per unit. A weight or volume cost falls back to
-- value while the packing list has no weights / volumes (basis_used shows it;
-- "Costs final" refuses that). A value cost on goods worth nothing falls back
-- to quantity.
create or replace function public.shipment_allocation(p_shipment_id uuid)
returns table (
  shipment_line_id uuid, order_line_id uuid, product_id uuid, qty numeric,
  goods_unit numeric, goods_inr numeric, extra_inr numeric, landed_unit numeric, breakdown jsonb
) language sql stable security definer set search_path = public as $$
  with l as (
    select sl.id, sl.order_line_id, ol.product_id, sl.qty,
           coalesce(sl.weight_kg, 0) as w, coalesce(sl.volume_cbm, 0) as v,
           round(ol.unit_price * case when o.currency = 'INR' then 1 else coalesce(o.exchange_rate, 0) end, 4) as goods_unit
      from public.shipment_lines sl
      join public.supply_order_lines ol on ol.id = sl.order_line_id
      join public.supply_orders o on o.id = ol.order_id
     where sl.shipment_id = p_shipment_id and public.has_role('super_admin', 'manager', 'warehouse')
  ), t as (
    select sum(qty * goods_unit) as tv, sum(qty) as tq, sum(w) as tw, sum(v) as tc from l
  ), c as (
    select sc.cost_type, sc.amount_inr,
           case when sc.basis = 'weight' and t.tw > 0 then 'weight'
                when sc.basis = 'volume' and t.tc > 0 then 'volume'
                when sc.basis = 'qty' then 'qty'
                when t.tv > 0 then 'value'
                else 'qty' end as used
      from public.shipment_costs sc, t
     where sc.shipment_id = p_shipment_id and sc.basis is not null
  ), s as (
    select l.id, c.cost_type,
           c.amount_inr * case c.used when 'weight' then l.w / t.tw when 'volume' then l.v / t.tc
                                      when 'qty' then l.qty / t.tq else (l.qty * l.goods_unit) / t.tv end as share
      from l cross join c cross join t
  )
  select l.id, l.order_line_id, l.product_id, l.qty, l.goods_unit,
         round(l.qty * l.goods_unit, 2),
         round(coalesce(sum(s.share), 0), 2),
         round(l.goods_unit + coalesce(sum(s.share), 0) / l.qty, 4),
         coalesce(jsonb_object_agg(s.cost_type, round(s.share, 2)) filter (where s.cost_type is not null), '{}'::jsonb)
    from l left join (select id, cost_type, sum(share) as share from s group by id, cost_type) s on s.id = l.id
   group by l.id, l.order_line_id, l.product_id, l.qty, l.goods_unit
$$;
revoke all on function public.shipment_allocation(uuid) from public, anon;
grant execute on function public.shipment_allocation(uuid) to authenticated;

-- How each spread cost is actually spread right now (the screen warns on a fallback).
create or replace function public.shipment_cost_basis(p_shipment_id uuid)
returns table (cost_id uuid, basis text, basis_used text)
language sql stable security definer set search_path = public as $$
  with t as (
    select sum(sl.qty * ol.unit_price * case when o.currency = 'INR' then 1 else coalesce(o.exchange_rate, 0) end) as tv,
           sum(coalesce(sl.weight_kg, 0)) as tw, sum(coalesce(sl.volume_cbm, 0)) as tc
      from public.shipment_lines sl
      join public.supply_order_lines ol on ol.id = sl.order_line_id
      join public.supply_orders o on o.id = ol.order_id
     where sl.shipment_id = p_shipment_id
  )
  select sc.id, sc.basis,
         case when sc.basis is null then null
              when sc.basis = 'weight' and t.tw > 0 then 'weight'
              when sc.basis = 'volume' and t.tc > 0 then 'volume'
              when sc.basis = 'qty' then 'qty'
              when coalesce(t.tv, 0) > 0 then 'value'
              else 'qty' end
    from public.shipment_costs sc, t
   where sc.shipment_id = p_shipment_id and public.has_role('super_admin', 'manager', 'warehouse')
$$;
revoke all on function public.shipment_cost_basis(uuid) from public, anon;
grant execute on function public.shipment_cost_basis(uuid) to authenticated;

-- Re-cost every batch received against the shipment; the product's cost price
-- follows a batch that passed QC when no later batch of it has.
create or replace function public.recost_shipment(p_shipment_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_final boolean;
begin
  select costs_final into v_final from public.shipments where id = p_shipment_id;
  update public.stock_batches b
     set unit_cost = a.landed_unit, goods_cost = a.goods_unit, landed_cost = round(a.landed_unit - a.goods_unit, 4),
         shipment_id = p_shipment_id, cost_status = case when v_final then 'actual' else 'estimated' end
    from public.goods_receipt_lines grl
    join public.goods_receipts gr on gr.id = grl.receipt_id and gr.shipment_id = p_shipment_id
    join public.shipment_allocation(p_shipment_id) a on a.order_line_id = grl.order_line_id
   where b.id = grl.batch_id;

  update public.products p
     set purchase_cost = case when p.purchase_cost_mode = 'inclusive' then round(b.unit_cost * (1 + p.gst_rate / 100), 2)
                              else round(b.unit_cost, 2) end
    from public.stock_batches b
   where b.shipment_id = p_shipment_id and p.id = b.product_id
     and exists (select 1 from public.goods_receipt_lines g where g.batch_id = b.id and g.qc_status = 'done' and g.accepted_qty > 0)
     and not exists (select 1 from public.stock_batches nb
                       join public.goods_receipt_lines ng on ng.batch_id = nb.id and ng.qc_status = 'done' and ng.accepted_qty > 0
                      where nb.product_id = b.product_id and nb.id <> b.id
                        and (nb.received_on, nb.created_at) > (b.received_on, b.created_at));
end $$;
revoke all on function public.recost_shipment(uuid) from public, anon, authenticated;

create or replace function public.shipment_event(p_shipment_id uuid, p_status text, p_note text default null)
returns void language sql security definer set search_path = public as $$
  insert into public.shipment_events (shipment_id, status, note) values (p_shipment_id, p_status, nullif(trim(p_note), ''));
$$;
revoke all on function public.shipment_event(uuid, text, text) from public, anon, authenticated;

-- Units of a PO line not yet put on another shipment or received without one.
create or replace function public.order_line_unshipped(p_order_line_id uuid, p_except_shipment uuid default null)
returns numeric language sql stable security definer set search_path = public as $$
  select ol.qty
       - coalesce((select sum(sl.qty) from public.shipment_lines sl join public.shipments s on s.id = sl.shipment_id
                    where sl.order_line_id = ol.id and s.status <> 'cancelled'
                      and s.id is distinct from p_except_shipment), 0)
       - coalesce((select sum(grl.received_qty + grl.short_qty) from public.goods_receipt_lines grl
                     join public.goods_receipts gr on gr.id = grl.receipt_id
                    where grl.order_line_id = ol.id and gr.shipment_id is null), 0)
    from public.supply_order_lines ol where ol.id = p_order_line_id and public.has_role('super_admin', 'manager', 'warehouse')
$$;
revoke all on function public.order_line_unshipped(uuid, uuid) from public, anon;
grant execute on function public.order_line_unshipped(uuid, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Shipments: save, move, cancel
-- -----------------------------------------------------------------------------
-- Lines: [{order_line_id, qty, weight_kg?, volume_cbm?}]. Once goods have been
-- received against the shipment, only weights and volumes can change.
create or replace function public.save_shipment(
  p_shipment_id uuid, p_mode text, p_forwarder_id uuid, p_bl_no text, p_container_no text,
  p_origin_port text, p_destination_port text, p_etd date, p_eta date,
  p_boe_no text, p_boe_date date, p_notes text, p_lines jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id       uuid := p_shipment_id;
  v_s        public.shipments%rowtype;
  v_line     jsonb;
  v_ol       public.supply_order_lines%rowtype;
  v_ostatus  text;
  v_qty      numeric;
  v_open     numeric;
  v_received boolean := false;
  v_n        integer := 0;
  v_seen     uuid[] := '{}';
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can make shipments' using errcode = '42501';
  end if;
  if p_mode not in ('sea', 'air', 'courier', 'road') then raise exception 'Choose how the goods travel' using errcode = 'P0001'; end if;
  if p_forwarder_id is not null and not exists (select 1 from public.suppliers where id = p_forwarder_id and is_active) then
    raise exception 'Choose an active forwarder' using errcode = 'P0001';
  end if;
  if p_etd is not null and p_eta is not null and p_eta < p_etd then
    raise exception 'The arrival date cannot be before the departure date' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Put at least one product on the shipment' using errcode = 'P0001';
  end if;

  if v_id is null then
    insert into public.shipments (shipment_no, mode) values (public.next_document_number('SHP', (now() at time zone 'Asia/Kolkata')::date), p_mode)
    returning id into v_id;
    perform public.shipment_event(v_id, 'planned', 'Created');
  else
    select * into v_s from public.shipments where id = v_id for update;
    if not found then raise exception 'Shipment not found' using errcode = 'P0002'; end if;
    if v_s.status = 'cancelled' then raise exception 'This shipment is cancelled' using errcode = 'P0001'; end if;
    if v_s.costs_final then raise exception 'Costs are final: reopen them to change the shipment' using errcode = 'P0001'; end if;
    v_received := exists (select 1 from public.goods_receipts where shipment_id = v_id);
  end if;

  update public.shipments
     set mode = p_mode, forwarder_id = p_forwarder_id, bl_no = nullif(trim(p_bl_no), ''),
         container_no = nullif(upper(trim(p_container_no)), ''), origin_port = nullif(trim(p_origin_port), ''),
         destination_port = nullif(trim(p_destination_port), ''), etd = p_etd, eta = p_eta,
         boe_no = nullif(trim(p_boe_no), ''), boe_date = p_boe_date, notes = nullif(trim(p_notes), '')
   where id = v_id;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_n := v_n + 1;
    v_qty := round(coalesce((v_line ->> 'qty')::numeric, 0), 3);
    if coalesce((v_line ->> 'weight_kg')::numeric, 0) < 0 or coalesce((v_line ->> 'volume_cbm')::numeric, 0) < 0 then
      raise exception 'Line %: weight and volume cannot be negative', v_n using errcode = 'P0001';
    end if;
    select * into v_ol from public.supply_order_lines where id = (v_line ->> 'order_line_id')::uuid;
    if not found then raise exception 'Line %: purchase order line not found', v_n using errcode = 'P0001'; end if;
    if v_ol.id = any (v_seen) then raise exception 'Line %: the same product line is on the shipment twice', v_n using errcode = 'P0001'; end if;
    v_seen := v_seen || v_ol.id;

    if v_received then
      if not exists (select 1 from public.shipment_lines where shipment_id = v_id and order_line_id = v_ol.id and qty = v_qty) then
        raise exception 'Goods have been received against this shipment: only weights and volumes can change'
          using errcode = 'P0001', hint = 'RECEIVED';
      end if;
      update public.shipment_lines
         set weight_kg = round((v_line ->> 'weight_kg')::numeric, 3), volume_cbm = round((v_line ->> 'volume_cbm')::numeric, 4)
       where shipment_id = v_id and order_line_id = v_ol.id;
      continue;
    end if;

    select status into v_ostatus from public.supply_orders where id = v_ol.order_id;
    if v_ostatus not in ('approved', 'ordered', 'in_production', 'ready', 'partly_received') then
      raise exception 'Line %: its purchase order must be approved and still open', v_n using errcode = 'P0001';
    end if;
    if v_qty <= 0 then raise exception 'Line %: quantity must be more than zero', v_n using errcode = 'P0001'; end if;
    v_open := public.order_line_unshipped(v_ol.id, v_id);
    if v_qty > v_open then
      raise exception 'Line %: only % still to ship on this order line', v_n, trim_scale(v_open)
        using errcode = 'P0001', hint = 'OVER_SHIP';
    end if;
  end loop;

  if v_received then
    if (select count(*) from public.shipment_lines where shipment_id = v_id) <> v_n then
      raise exception 'Goods have been received against this shipment: only weights and volumes can change'
        using errcode = 'P0001', hint = 'RECEIVED';
    end if;
  else
    delete from public.shipment_lines where shipment_id = v_id;
    insert into public.shipment_lines (shipment_id, order_line_id, qty, weight_kg, volume_cbm)
    select v_id, (x ->> 'order_line_id')::uuid, round((x ->> 'qty')::numeric, 3),
           round((x ->> 'weight_kg')::numeric, 3), round((x ->> 'volume_cbm')::numeric, 4)
      from jsonb_array_elements(p_lines) x;
  end if;

  perform public.recost_shipment(v_id);
  return v_id;
end $$;
revoke all on function public.save_shipment(uuid, text, uuid, text, text, text, text, date, date, text, date, text, jsonb) from public, anon;
grant execute on function public.save_shipment(uuid, text, uuid, text, text, text, text, date, date, text, date, text, jsonb) to authenticated;

-- Move a shipment forward: in_transit (shipped on), at_port (arrived on),
-- cleared (customs cleared on). Steps may be skipped. "Delivered" is set by
-- the goods receipt that brings in the last unit.
create or replace function public.move_shipment(p_shipment_id uuid, p_action text, p_on date, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_s    public.shipments%rowtype;
  v_rank constant text[] := array['planned', 'in_transit', 'at_port', 'cleared', 'delivered'];
  v_on   date := coalesce(p_on, (now() at time zone 'Asia/Kolkata')::date);
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can change a shipment' using errcode = '42501';
  end if;
  select * into v_s from public.shipments where id = p_shipment_id for update;
  if not found then raise exception 'Shipment not found' using errcode = 'P0002'; end if;
  if p_action not in ('in_transit', 'at_port', 'cleared') then raise exception 'Unknown step' using errcode = 'P0001'; end if;
  if v_s.status = 'cancelled' then raise exception 'This shipment is cancelled' using errcode = 'P0001'; end if;
  if array_position(v_rank, p_action) <= array_position(v_rank, v_s.status) then
    raise exception 'The shipment is already past that step' using errcode = 'P0001';
  end if;
  if v_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date cannot be in the future' using errcode = 'P0001'; end if;
  if p_action = 'in_transit' and not exists (select 1 from public.shipment_lines where shipment_id = p_shipment_id) then
    raise exception 'Put at least one product on the shipment' using errcode = 'P0001';
  end if;

  update public.shipments
     set status = p_action,
         shipped_on   = case when p_action = 'in_transit' then v_on else shipped_on end,
         arrived_on   = case when p_action = 'at_port' then v_on else arrived_on end,
         cleared_on   = case when p_action = 'cleared' then v_on else cleared_on end
   where id = p_shipment_id;
  perform public.shipment_event(p_shipment_id, p_action,
    coalesce(nullif(trim(p_note), ''), to_char(v_on, 'DD-Mon-YYYY')));
end $$;
revoke all on function public.move_shipment(uuid, text, date, text) from public, anon;
grant execute on function public.move_shipment(uuid, text, date, text) to authenticated;

create or replace function public.cancel_shipment(p_shipment_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_s public.shipments%rowtype;
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can cancel a shipment' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter a reason' using errcode = 'P0001'; end if;
  select * into v_s from public.shipments where id = p_shipment_id for update;
  if not found then raise exception 'Shipment not found' using errcode = 'P0002'; end if;
  if v_s.status = 'cancelled' then raise exception 'Already cancelled' using errcode = 'P0001'; end if;
  if exists (select 1 from public.goods_receipts where shipment_id = p_shipment_id) then
    raise exception 'Goods have been received against this shipment' using errcode = 'P0001';
  end if;
  update public.shipments set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = trim(p_reason)
   where id = p_shipment_id;
  perform public.shipment_event(p_shipment_id, 'cancelled', trim(p_reason));
end $$;
revoke all on function public.cancel_shipment(uuid, text) from public, anon;
grant execute on function public.cancel_shipment(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Shipment costs
-- -----------------------------------------------------------------------------
create or replace function public.save_shipment_cost(
  p_cost_id uuid, p_shipment_id uuid, p_cost_type text, p_vendor_id uuid, p_bill_no text, p_bill_date date,
  p_currency text, p_amount numeric, p_exchange_rate numeric, p_basis text, p_is_estimate boolean, p_notes text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id    uuid := p_cost_id;
  v_s     public.shipments%rowtype;
  v_basis text;
  v_inr   numeric;
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can enter shipment costs' using errcode = '42501';
  end if;
  if v_id is not null then
    select shipment_id into p_shipment_id from public.shipment_costs where id = v_id;
    if not found then raise exception 'Cost not found' using errcode = 'P0002'; end if;
  end if;
  select * into v_s from public.shipments where id = p_shipment_id for update;
  if not found then raise exception 'Shipment not found' using errcode = 'P0002'; end if;
  if v_s.status = 'cancelled' then raise exception 'This shipment is cancelled' using errcode = 'P0001'; end if;
  if v_s.costs_final then raise exception 'Costs are final: a Super Admin can reopen them' using errcode = 'P0001', hint = 'FINAL'; end if;
  if p_cost_type not in ('freight', 'insurance', 'customs_duty', 'sws', 'import_igst', 'port', 'cha', 'transport', 'other') then
    raise exception 'Choose the kind of cost' using errcode = 'P0001';
  end if;
  if p_currency not in ('INR', 'CNY', 'USD') then raise exception 'Choose the currency' using errcode = 'P0001'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter the amount' using errcode = 'P0001'; end if;
  if p_currency <> 'INR' and (p_exchange_rate is null or p_exchange_rate <= 0) then
    raise exception 'Enter the exchange rate' using errcode = 'P0001';
  end if;
  if p_vendor_id is not null and not exists (select 1 from public.suppliers where id = p_vendor_id) then
    raise exception 'Choose who billed it' using errcode = 'P0001';
  end if;
  if p_bill_date is not null and p_bill_date > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'The bill date cannot be in the future' using errcode = 'P0001';
  end if;

  if p_cost_type = 'import_igst' then
    v_basis := null;
  else
    v_basis := coalesce(p_basis, case p_cost_type when 'freight' then 'volume' when 'port' then 'volume'
                                                  when 'transport' then 'weight' else 'value' end);
    if v_basis not in ('value', 'qty', 'weight', 'volume') then raise exception 'Choose how the cost is spread' using errcode = 'P0001'; end if;
  end if;
  v_inr := case when p_currency = 'INR' then round(p_amount, 2) else round(p_amount * p_exchange_rate, 2) end;

  if v_id is null then
    insert into public.shipment_costs (shipment_id, cost_type, vendor_id, bill_no, bill_date, currency, amount_fc, exchange_rate,
                                       amount_inr, basis, is_estimate, notes)
    values (p_shipment_id, p_cost_type, p_vendor_id, nullif(trim(p_bill_no), ''), p_bill_date, p_currency, round(p_amount, 2),
            case when p_currency = 'INR' then null else round(p_exchange_rate, 6) end, v_inr, v_basis,
            coalesce(p_is_estimate, true), nullif(trim(p_notes), ''))
    returning id into v_id;
  else
    update public.shipment_costs
       set cost_type = p_cost_type, vendor_id = p_vendor_id, bill_no = nullif(trim(p_bill_no), ''), bill_date = p_bill_date,
           currency = p_currency, amount_fc = round(p_amount, 2),
           exchange_rate = case when p_currency = 'INR' then null else round(p_exchange_rate, 6) end,
           amount_inr = v_inr, basis = v_basis, is_estimate = coalesce(p_is_estimate, true), notes = nullif(trim(p_notes), '')
     where id = v_id;
  end if;
  perform public.recost_shipment(p_shipment_id);
  return v_id;
end $$;
revoke all on function public.save_shipment_cost(uuid, uuid, text, uuid, text, date, text, numeric, numeric, text, boolean, text) from public, anon;
grant execute on function public.save_shipment_cost(uuid, uuid, text, uuid, text, date, text, numeric, numeric, text, boolean, text) to authenticated;

create or replace function public.delete_shipment_cost(p_cost_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_sid uuid;
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can remove shipment costs' using errcode = '42501';
  end if;
  select shipment_id into v_sid from public.shipment_costs where id = p_cost_id;
  if not found then raise exception 'Cost not found' using errcode = 'P0002'; end if;
  if (select costs_final from public.shipments where id = v_sid for update) then
    raise exception 'Costs are final: a Super Admin can reopen them' using errcode = 'P0001', hint = 'FINAL';
  end if;
  delete from public.shipment_costs where id = p_cost_id;
  perform public.recost_shipment(v_sid);
end $$;
revoke all on function public.delete_shipment_cost(uuid) from public, anon;
grant execute on function public.delete_shipment_cost(uuid) to authenticated;

-- Costs final: every unit on the shipment received (or marked short), no
-- estimated cost left, weights / volumes there for the costs spread by them.
-- Batches become actual. p_final = false reopens (Super Admin).
create or replace function public.finalize_shipment_costs(p_shipment_id uuid, p_final boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_s public.shipments%rowtype;
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can finalise shipment costs' using errcode = '42501';
  end if;
  select * into v_s from public.shipments where id = p_shipment_id for update;
  if not found then raise exception 'Shipment not found' using errcode = 'P0002'; end if;

  if p_final then
    if v_s.costs_final then raise exception 'Costs are already final' using errcode = 'P0001'; end if;
    if v_s.status <> 'delivered' then
      raise exception 'Receive every unit on the shipment first (or mark what will not come)' using errcode = 'P0001', hint = 'NOT_DELIVERED';
    end if;
    if not exists (select 1 from public.shipment_costs where shipment_id = p_shipment_id and basis is not null) then
      raise exception 'Enter the shipment costs first' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.shipment_costs where shipment_id = p_shipment_id and is_estimate) then
      raise exception 'Some costs are still estimates: enter the bill amounts first' using errcode = 'P0001', hint = 'ESTIMATES';
    end if;
    if exists (select 1 from public.shipment_cost_basis(p_shipment_id) where basis_used is distinct from basis) then
      raise exception 'Enter the weight / volume of every line for the costs spread by them' using errcode = 'P0001', hint = 'NO_MEASURES';
    end if;
    update public.shipments set costs_final = true, finalized_by = auth.uid(), finalized_at = now() where id = p_shipment_id;
    perform public.shipment_event(p_shipment_id, 'costs_final', coalesce(nullif(trim(p_note), ''), 'Costs final'));
  else
    if not public.has_role('super_admin') then
      raise exception 'Only a Super Admin can reopen final costs' using errcode = '42501';
    end if;
    if not v_s.costs_final then raise exception 'Costs are not final' using errcode = 'P0001'; end if;
    if coalesce(trim(p_note), '') = '' then raise exception 'Write why the costs are reopened' using errcode = 'P0001'; end if;
    update public.shipments set costs_final = false, finalized_by = null, finalized_at = null where id = p_shipment_id;
    perform public.shipment_event(p_shipment_id, 'costs_reopened', trim(p_note));
  end if;
  perform public.recost_shipment(p_shipment_id);
end $$;
revoke all on function public.finalize_shipment_costs(uuid, boolean, text) from public, anon;
grant execute on function public.finalize_shipment_costs(uuid, boolean, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Goods receipt, now optionally against a shipment (same as 0055 otherwise).
-- With a shipment: every line must be on it, and no more than it carries can be
-- received / marked short; batches get the shipment's landed cost; the shipment
-- becomes "delivered" when all it carries is in (or short).
-- -----------------------------------------------------------------------------
drop function public.receive_supply_order(uuid, uuid, date, text, text, text, jsonb);
create function public.receive_supply_order(
  p_order_id uuid, p_warehouse_id uuid, p_received_on date, p_vehicle text, p_transporter text, p_notes text, p_lines jsonb,
  p_shipment_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_o       public.supply_orders%rowtype;
  v_wh      public.warehouses%rowtype;
  v_sh      public.shipments%rowtype;
  v_rej     uuid;
  v_grn     uuid;
  v_line    jsonb;
  v_ol      public.supply_order_lines%rowtype;
  v_recv    numeric;
  v_dmg     numeric;
  v_short   numeric;
  v_cost    numeric;
  v_batch   uuid;
  v_onship  numeric;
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
  if p_shipment_id is not null then
    select * into v_sh from public.shipments where id = p_shipment_id for update;
    if not found then raise exception 'Shipment not found' using errcode = 'P0002'; end if;
    if v_sh.status in ('cancelled', 'delivered') then
      raise exception 'Goods can be received only against a shipment that is still on its way' using errcode = 'P0001';
    end if;
  end if;
  if jsonb_typeof(p_lines) <> 'array' then raise exception 'Enter what arrived' using errcode = 'P0001'; end if;

  insert into public.goods_receipts (grn_no, order_id, warehouse_id, received_on, vehicle_no, transporter, notes, shipment_id)
  values (public.next_document_number('GRN', v_date), p_order_id, p_warehouse_id, v_date,
          nullif(trim(p_vehicle), ''), nullif(trim(p_transporter), ''), nullif(trim(p_notes), ''), p_shipment_id)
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
    if p_shipment_id is not null then
      v_onship := null;
      select sl.qty - coalesce((select sum(grl.received_qty + grl.short_qty)
                                  from public.goods_receipt_lines grl
                                  join public.goods_receipts gr on gr.id = grl.receipt_id
                                 where gr.shipment_id = p_shipment_id and grl.order_line_id = v_ol.id
                                   and gr.id <> v_grn), 0)
        into v_onship
        from public.shipment_lines sl where sl.shipment_id = p_shipment_id and sl.order_line_id = v_ol.id;
      if v_onship is null then
        raise exception 'Line %: this product line is not on the shipment', v_ol.line_no using errcode = 'P0001', hint = 'NOT_ON_SHIPMENT';
      end if;
      if v_recv + v_short > v_onship then
        raise exception 'Line %: the shipment carries only % more', v_ol.line_no, trim_scale(v_onship)
          using errcode = 'P0001', hint = 'OVER_SHIPMENT';
      end if;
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
                                    'Goods receipt ' || (select grn_no from public.goods_receipts where id = v_grn)
                                    || case when p_shipment_id is not null then ' · shipment ' || v_sh.shipment_no else '' end);

  if p_shipment_id is not null then
    perform public.recost_shipment(p_shipment_id);
    if not exists (
      select 1 from public.shipment_lines sl
       where sl.shipment_id = p_shipment_id
         and sl.qty > coalesce((select sum(grl.received_qty + grl.short_qty) from public.goods_receipt_lines grl
                                  join public.goods_receipts gr on gr.id = grl.receipt_id
                                 where gr.shipment_id = p_shipment_id and grl.order_line_id = sl.order_line_id), 0)) then
      update public.shipments set status = 'delivered', delivered_on = v_date,
             arrived_on = coalesce(arrived_on, v_date)
       where id = p_shipment_id;
      perform public.shipment_event(p_shipment_id, 'delivered', 'All goods received');
    end if;
  end if;
  return v_grn;
end $$;
revoke all on function public.receive_supply_order(uuid, uuid, date, text, text, text, jsonb, uuid) from public, anon;
grant execute on function public.receive_supply_order(uuid, uuid, date, text, text, text, jsonb, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Stock value: a batch's units at the batch's current cost
-- -----------------------------------------------------------------------------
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

-- batch_stock with the cost split (columns added at the end).
create or replace view public.batch_stock with (security_invoker = true) as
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

-- -----------------------------------------------------------------------------
-- Owners: every owner-rights function sits inside the fence
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.shipment_allocation(uuid) owner to app_definer;
alter function public.shipment_cost_basis(uuid) owner to app_definer;
alter function public.recost_shipment(uuid) owner to app_definer;
alter function public.shipment_event(uuid, text, text) owner to app_definer;
alter function public.order_line_unshipped(uuid, uuid) owner to app_definer;
alter function public.save_shipment(uuid, text, uuid, text, text, text, text, date, date, text, date, text, jsonb) owner to app_definer;
alter function public.move_shipment(uuid, text, date, text) owner to app_definer;
alter function public.cancel_shipment(uuid, text) owner to app_definer;
alter function public.save_shipment_cost(uuid, uuid, text, uuid, text, date, text, numeric, numeric, text, boolean, text) owner to app_definer;
alter function public.delete_shipment_cost(uuid) owner to app_definer;
alter function public.finalize_shipment_costs(uuid, boolean, text) owner to app_definer;
alter function public.receive_supply_order(uuid, uuid, date, text, text, text, jsonb, uuid) owner to app_definer;
revoke create on schema public from app_definer;

-- -----------------------------------------------------------------------------
-- Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0057 check failed: owner-rights function outside the fence';
  end if;
  if exists (select 1 from public.stock_batches where shipment_id is not null or goods_cost is not null)
     or exists (select 1 from public.goods_receipts where shipment_id is not null) then
    raise exception '0057 check failed: existing receipts and batches must be unchanged';
  end if;
end $$;
