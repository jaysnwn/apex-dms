-- =============================================================================
-- Supply chain, step 1: foundations and China purchasing (0055)
--
-- Asked by Jay 12 Dec 2026 (CONQRETE supply chain brief; decisions in the doc
-- "CONQRETE supply chain: requirements analysis"). For a business with the
-- supply chain switched on (CONQRETE CORP); every existing business, Apex
-- included, keeps working exactly as today:
--
--   1. company_settings.supply_chain: the switch (NULL = off).
--   2. products.item_type: NULL = finished good (sellable, as today);
--      component / packaging / consumable cannot be put on a quotation.
--   3. warehouses.purpose + site: NULL = a normal saleable warehouse (as
--      today). receiving / qc_hold / rejected / production hold stock that is
--      not available for sale: product_available and product_stock leave them
--      out, and nothing can be dispatched from them. Sites group them
--      ("Delhi", "Sangamner") and can be renamed or moved later.
--   4. suppliers: China and other supplier details (kind, country, currency,
--      local name, WeChat, website, MOQ, categories, rating).
--   5. stock_batches + stock_movements.batch_id: every unit received through
--      the supply chain belongs to a batch with its own cost (INR, without
--      recoverable GST). Existing movements simply have no batch.
--   6. exchange_rates: the history of rates entered (RMB, USD).
--   7. supply_orders (+ lines, + events): purchase orders in CNY / USD / INR,
--      exchange rate frozen at approval, approved by someone other than the
--      person who made it (a Super Admin may approve his own), status trail.
--   8. goods_receipts (+ lines): ordered / received / damaged / short counted
--      apart; good units go to a QC hold warehouse as a new batch, damaged
--      units to the site's Rejected warehouse; QC then moves units to a
--      saleable (or production) warehouse or to Rejected. The batch cost
--      becomes the stock_in cost (stock value, margins) and the product's cost.
--
-- Shipments, landed cost, supplier bills and payments in foreign currency come
-- in the next step. Rollback: supabase/rollback/20261212000055_to_0054_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1–4. Switch, item types, warehouse purpose, supplier details
-- -----------------------------------------------------------------------------
alter table public.company_settings add column supply_chain boolean;
comment on column public.company_settings.supply_chain is 'Supply chain modules on for this business. NULL = off.';

alter table public.products add column item_type text
  constraint products_item_type_check check (item_type is null or item_type in ('component', 'packaging', 'consumable'));
comment on column public.products.item_type is 'NULL = finished good (sellable). component / packaging / consumable: used in purchasing and production only.';

alter table public.warehouses
  add column purpose text constraint warehouses_purpose_check
    check (purpose is null or purpose in ('receiving', 'qc_hold', 'rejected', 'production')),
  add column site text constraint warehouses_site_check check (site is null or length(trim(site)) between 1 and 60);
comment on column public.warehouses.purpose is 'NULL = saleable stock. receiving / qc_hold / rejected / production: not available for sale.';
comment on column public.warehouses.site is 'The place the warehouse belongs to (e.g. Delhi, Sangamner).';

alter table public.suppliers
  add column supplier_kind text constraint suppliers_kind_check
    check (supplier_kind is null or supplier_kind in ('china', 'packaging', 'freight', 'customs', 'transport', 'other')),
  add column country text,
  add column currency char(3) constraint suppliers_currency_check check (currency is null or currency in ('INR', 'CNY', 'USD')),
  add column local_name text,
  add column wechat text,
  add column website text,
  add column moq text,
  add column categories text,
  add column rating smallint constraint suppliers_rating_check check (rating is null or rating between 1 and 5);

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create or replace function public.supply_chain_on()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select supply_chain from public.company_settings
                    where tenant_id = public.current_tenant_id() limit 1), false)
$$;
revoke all on function public.supply_chain_on() from public, anon;
grant execute on function public.supply_chain_on() to authenticated;

create or replace function public.require_supply_chain()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.supply_chain_on() then
    raise exception 'Supply chain is not switched on for this business' using errcode = '42501';
  end if;
end $$;
revoke all on function public.require_supply_chain() from public, anon, authenticated;

-- Only finished goods can be sold.
create or replace function public.order_line_sellable_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select item_type from public.products where id = new.product_id) is not null then
    raise exception 'Only finished goods can be put on a quotation' using errcode = 'P0001', hint = 'NOT_SELLABLE';
  end if;
  return new;
end $$;
create trigger order_lines_sellable before insert or update of product_id on public.order_lines
  for each row execute function public.order_line_sellable_guard();

-- Nothing is dispatched from a receiving / QC hold / rejected / production warehouse.
create or replace function public.dispatch_warehouse_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.movement_type = 'dispatch'
     and (select purpose from public.warehouses where id = new.warehouse_id) is not null then
    raise exception 'Goods cannot be dispatched from a receiving, QC hold, rejected or production warehouse'
      using errcode = 'P0001', hint = 'HELD_WAREHOUSE';
  end if;
  return new;
end $$;
create trigger stock_movements_dispatch_warehouse before insert on public.stock_movements
  for each row execute function public.dispatch_warehouse_guard();

-- Available for sale = stock in saleable warehouses only (all of Apex's are).
create or replace function public.product_available(p_product_id uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select sum(sm.qty) from public.stock_movements sm
                     join public.warehouses w on w.id = sm.warehouse_id
                    where sm.product_id = p_product_id and w.purpose is null), 0)
       - coalesce((select sum(il.qty)
                     from public.invoice_lines il
                     join public.invoices i on i.id = il.invoice_id
                     left join public.dispatches d on d.invoice_id = i.id
                    where il.product_id = p_product_id and i.status = 'issued'
                      and (d.id is null or d.status = 'picking')), 0)
$$;
revoke execute on function public.product_available(uuid) from public, anon, authenticated;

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
     left join ( select soh.product_id, sum(soh.on_hand) as on_hand
                   from public.stock_on_hand soh
                   join public.warehouses w on w.id = soh.warehouse_id
                  where w.purpose is null
                  group by soh.product_id) oh on oh.product_id = p.id
     left join public.stock_reserved r on r.product_id = p.id
  where public.is_active_user() and (p.brand_id = any ((( select public.my_brand_ids() as my_brand_ids))::uuid[]));

-- -----------------------------------------------------------------------------
-- 5. Batches
-- -----------------------------------------------------------------------------
create table public.stock_batches (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id),
  batch_no     text not null,
  product_id   uuid not null,
  source_type  text not null check (source_type in ('supply_order', 'opening', 'work_order', 'other')),
  source_id    uuid,
  supplier_id  uuid,
  unit_cost    numeric(14,4) not null default 0 check (unit_cost >= 0),
  cost_status  text not null default 'estimated' check (cost_status in ('estimated', 'actual')),
  received_on  date,
  notes        text,
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  unique (tenant_id, batch_no),
  unique (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  foreign key (tenant_id, supplier_id) references public.suppliers (tenant_id, id)
);
create index stock_batches_product_idx on public.stock_batches (product_id, received_on desc);
create index stock_batches_source_idx on public.stock_batches (source_type, source_id);
comment on table public.stock_batches is 'A lot of one product with its own origin and cost (INR, without recoverable GST).';

alter table public.stock_movements add column batch_id uuid;
alter table public.stock_movements
  add constraint stock_movements_batch_fkey foreign key (tenant_id, batch_id) references public.stock_batches (tenant_id, id);
create index stock_movements_batch_idx on public.stock_movements (batch_id) where batch_id is not null;

-- -----------------------------------------------------------------------------
-- 6. Exchange rates
-- -----------------------------------------------------------------------------
create table public.exchange_rates (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id),
  currency    char(3) not null check (currency in ('CNY', 'USD')),
  rate_date   date not null,
  rate        numeric(14,6) not null check (rate > 0),
  source      text,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (tenant_id, currency, rate_date),
  unique (tenant_id, id)
);
comment on table public.exchange_rates is 'Rupees for one unit of the currency, as entered on a date. Documents keep their own frozen copy.';

-- -----------------------------------------------------------------------------
-- 7. Supply purchase orders
-- -----------------------------------------------------------------------------
create table public.supply_orders (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id),
  po_no              text not null,
  supplier_id        uuid not null,
  currency           char(3) not null default 'CNY' check (currency in ('INR', 'CNY', 'USD')),
  exchange_rate      numeric(14,6) check (exchange_rate is null or exchange_rate > 0),
  rate_date          date,
  rate_source        text,
  status             text not null default 'draft' check (status in
                       ('draft', 'pending_approval', 'approved', 'ordered', 'in_production', 'ready',
                        'partly_received', 'received', 'closed', 'cancelled')),
  order_date         date not null default ((now() at time zone 'Asia/Kolkata')::date),
  expected_ready     date,
  expected_dispatch  date,
  expected_arrival   date,
  warehouse_id       uuid,
  payment_terms      text,
  advance_pct        numeric(5,2) check (advance_pct is null or advance_pct between 0 and 100),
  notes              text,
  total_fc           numeric(16,2) not null default 0,
  total_inr          numeric(16,2) not null default 0,
  submitted_by       uuid,
  submitted_at       timestamptz,
  approved_by        uuid,
  approved_at        timestamptz,
  cancelled_by       uuid,
  cancelled_at       timestamptz,
  cancel_reason      text,
  created_by         uuid default auth.uid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (tenant_id, po_no),
  unique (tenant_id, id),
  foreign key (tenant_id, supplier_id) references public.suppliers (tenant_id, id),
  foreign key (tenant_id, warehouse_id) references public.warehouses (tenant_id, id),
  check (currency = 'INR' or status in ('draft', 'cancelled') or exchange_rate is not null)
);
create index supply_orders_supplier_idx on public.supply_orders (supplier_id, order_date desc);
create index supply_orders_status_idx on public.supply_orders (tenant_id, status, order_date desc);
create trigger supply_orders_updated_at before update on public.supply_orders
  for each row execute function public.set_updated_at();

create table public.supply_order_lines (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id),
  order_id       uuid not null,
  line_no        integer not null,
  product_id     uuid not null,
  qty            numeric(12,3) not null check (qty > 0),
  unit_price     numeric(14,4) not null check (unit_price >= 0),
  supplier_code  text,
  notes          text,
  received_qty   numeric(12,3) not null default 0 check (received_qty >= 0),
  damaged_qty    numeric(12,3) not null default 0 check (damaged_qty >= 0),
  short_qty      numeric(12,3) not null default 0 check (short_qty >= 0),
  unique (tenant_id, id),
  unique (order_id, line_no),
  foreign key (tenant_id, order_id) references public.supply_orders (tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  check (damaged_qty <= received_qty)
);
create index supply_order_lines_product_idx on public.supply_order_lines (product_id);

create table public.supply_order_events (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id),
  order_id    uuid not null,
  status      text not null,
  note        text,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, order_id) references public.supply_orders (tenant_id, id) on delete cascade
);
create index supply_order_events_order_idx on public.supply_order_events (order_id, created_at);

-- -----------------------------------------------------------------------------
-- 8. Goods receipts and QC
-- -----------------------------------------------------------------------------
create table public.goods_receipts (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id),
  grn_no        text not null,
  order_id      uuid not null,
  warehouse_id  uuid not null,
  received_on   date not null,
  vehicle_no    text,
  transporter   text,
  notes         text,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (tenant_id, grn_no),
  unique (tenant_id, id),
  foreign key (tenant_id, order_id) references public.supply_orders (tenant_id, id),
  foreign key (tenant_id, warehouse_id) references public.warehouses (tenant_id, id)
);
create index goods_receipts_order_idx on public.goods_receipts (order_id);

create table public.goods_receipt_lines (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id),
  receipt_id     uuid not null,
  order_line_id  uuid not null,
  product_id     uuid not null,
  batch_id       uuid,
  received_qty   numeric(12,3) not null default 0 check (received_qty >= 0),
  damaged_qty    numeric(12,3) not null default 0 check (damaged_qty >= 0),
  short_qty      numeric(12,3) not null default 0 check (short_qty >= 0),
  qc_status      text not null default 'pending' check (qc_status in ('pending', 'done', 'none')),
  accepted_qty   numeric(12,3) not null default 0 check (accepted_qty >= 0),
  rejected_qty   numeric(12,3) not null default 0 check (rejected_qty >= 0),
  qc_warehouse_id uuid,
  qc_note        text,
  qc_by          uuid,
  qc_at          timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, receipt_id) references public.goods_receipts (tenant_id, id) on delete cascade,
  foreign key (tenant_id, order_line_id) references public.supply_order_lines (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  foreign key (tenant_id, batch_id) references public.stock_batches (tenant_id, id),
  foreign key (tenant_id, qc_warehouse_id) references public.warehouses (tenant_id, id),
  check (damaged_qty <= received_qty),
  check (qc_status <> 'done' or accepted_qty + rejected_qty = received_qty - damaged_qty)
);
create index goods_receipt_lines_receipt_idx on public.goods_receipt_lines (receipt_id);
create index goods_receipt_lines_pending_idx on public.goods_receipt_lines (tenant_id) where qc_status = 'pending';

-- -----------------------------------------------------------------------------
-- Tenant stamping, audit, row-level security for the new tables
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['stock_batches', 'exchange_rates', 'supply_orders', 'supply_order_lines',
                           'supply_order_events', 'goods_receipts', 'goods_receipt_lines'] loop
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
-- Functions: exchange rates
-- -----------------------------------------------------------------------------
create or replace function public.save_exchange_rate(p_currency text, p_rate_date date, p_rate numeric, p_source text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can enter exchange rates' using errcode = '42501';
  end if;
  if p_currency not in ('CNY', 'USD') then raise exception 'Choose RMB or USD' using errcode = 'P0001'; end if;
  if p_rate is null or p_rate <= 0 then raise exception 'Enter the rate in rupees' using errcode = 'P0001'; end if;
  if p_rate_date is null or p_rate_date > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'The rate date cannot be in the future' using errcode = 'P0001';
  end if;
  insert into public.exchange_rates (currency, rate_date, rate, source)
  values (p_currency, p_rate_date, round(p_rate, 6), nullif(trim(p_source), ''))
  on conflict (tenant_id, currency, rate_date)
  do update set rate = excluded.rate, source = excluded.source, created_by = auth.uid(), created_at = now()
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.save_exchange_rate(text, date, numeric, text) from public, anon;
grant execute on function public.save_exchange_rate(text, date, numeric, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Functions: purchase orders
-- -----------------------------------------------------------------------------
create or replace function public.supply_order_event(p_order_id uuid, p_status text, p_note text default null)
returns void language sql security definer set search_path = public as $$
  insert into public.supply_order_events (order_id, status, note) values (p_order_id, p_status, nullif(trim(p_note), ''));
$$;
revoke all on function public.supply_order_event(uuid, text, text) from public, anon, authenticated;

create or replace function public.supply_order_totals(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_fc numeric; v_rate numeric; v_cur text;
begin
  select currency, exchange_rate into v_cur, v_rate from public.supply_orders where id = p_order_id;
  select coalesce(sum(round(qty * unit_price, 2)), 0) into v_fc from public.supply_order_lines where order_id = p_order_id;
  update public.supply_orders
     set total_fc = v_fc,
         total_inr = case when v_cur = 'INR' then v_fc else round(v_fc * coalesce(v_rate, 0), 2) end
   where id = p_order_id;
end $$;
revoke all on function public.supply_order_totals(uuid) from public, anon, authenticated;

-- Create or change a draft purchase order. Lines: [{product_id, qty, unit_price, supplier_code?, notes?}]
create or replace function public.save_supply_order(
  p_order_id uuid, p_supplier_id uuid, p_currency text, p_exchange_rate numeric, p_rate_date date, p_rate_source text,
  p_warehouse_id uuid, p_order_date date, p_expected_ready date, p_expected_dispatch date, p_expected_arrival date,
  p_payment_terms text, p_advance_pct numeric, p_notes text, p_lines jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id    uuid := p_order_id;
  v_o     public.supply_orders%rowtype;
  v_line  jsonb;
  v_n     integer := 0;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_date  date := coalesce(p_order_date, (now() at time zone 'Asia/Kolkata')::date);
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can make purchase orders' using errcode = '42501';
  end if;
  if p_currency not in ('INR', 'CNY', 'USD') then raise exception 'Choose the currency' using errcode = 'P0001'; end if;
  if p_currency <> 'INR' and p_exchange_rate is not null and p_exchange_rate <= 0 then
    raise exception 'The exchange rate must be more than zero' using errcode = 'P0001';
  end if;
  if v_date > v_today then raise exception 'The order date cannot be in the future' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.suppliers where id = p_supplier_id and is_active) then
    raise exception 'Choose an active supplier' using errcode = 'P0001';
  end if;
  if p_warehouse_id is not null and not exists (select 1 from public.warehouses where id = p_warehouse_id and is_active) then
    raise exception 'Choose an active warehouse' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one product' using errcode = 'P0001';
  end if;

  if v_id is null then
    insert into public.supply_orders (po_no, supplier_id, currency, order_date)
    values (public.next_document_number('PO', v_date), p_supplier_id, p_currency, v_date)
    returning id into v_id;
    perform public.supply_order_event(v_id, 'draft', 'Created');
  else
    select * into v_o from public.supply_orders where id = v_id for update;
    if not found then raise exception 'Purchase order not found' using errcode = 'P0002'; end if;
    if v_o.status <> 'draft' then
      raise exception 'Only a draft can be changed. Send it back to draft first.' using errcode = 'P0001';
    end if;
  end if;

  update public.supply_orders
     set supplier_id = p_supplier_id, currency = p_currency,
         exchange_rate = case when p_currency = 'INR' then null else round(p_exchange_rate, 6) end,
         rate_date = case when p_currency = 'INR' then null else p_rate_date end,
         rate_source = case when p_currency = 'INR' then null else nullif(trim(p_rate_source), '') end,
         warehouse_id = p_warehouse_id, order_date = v_date,
         expected_ready = p_expected_ready, expected_dispatch = p_expected_dispatch, expected_arrival = p_expected_arrival,
         payment_terms = nullif(trim(p_payment_terms), ''), advance_pct = p_advance_pct, notes = nullif(trim(p_notes), '')
   where id = v_id;

  delete from public.supply_order_lines where order_id = v_id;
  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_n := v_n + 1;
    if not exists (select 1 from public.products where id = (v_line ->> 'product_id')::uuid and is_active) then
      raise exception 'Line %: choose an active product', v_n using errcode = 'P0001';
    end if;
    if coalesce((v_line ->> 'qty')::numeric, 0) <= 0 then
      raise exception 'Line %: quantity must be more than zero', v_n using errcode = 'P0001';
    end if;
    if coalesce((v_line ->> 'unit_price')::numeric, -1) < 0 then
      raise exception 'Line %: enter the price', v_n using errcode = 'P0001';
    end if;
    insert into public.supply_order_lines (order_id, line_no, product_id, qty, unit_price, supplier_code, notes)
    values (v_id, v_n, (v_line ->> 'product_id')::uuid, round((v_line ->> 'qty')::numeric, 3),
            round((v_line ->> 'unit_price')::numeric, 4), nullif(trim(v_line ->> 'supplier_code'), ''),
            nullif(trim(v_line ->> 'notes'), ''));
  end loop;

  perform public.supply_order_totals(v_id);
  return v_id;
end $$;
revoke all on function public.save_supply_order(uuid, uuid, text, numeric, date, text, uuid, date, date, date, date, text, numeric, text, jsonb) from public, anon;
grant execute on function public.save_supply_order(uuid, uuid, text, numeric, date, text, uuid, date, date, date, date, text, numeric, text, jsonb) to authenticated;

-- Move a purchase order along. p_action:
--   submit   draft -> pending_approval (needs lines and, for RMB / USD, a rate)
--   approve  pending_approval -> approved (not by the person who submitted it, unless a Super Admin); freezes prices and rate
--   reject   pending_approval -> draft (note required)
--   ordered / in_production / ready   forward only, after approval
--   reopen   approved -> draft (Super Admin; nothing received)
create or replace function public.move_supply_order(p_order_id uuid, p_action text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_o     public.supply_orders%rowtype;
  v_next  text;
  v_rank  constant text[] := array['approved', 'ordered', 'in_production', 'ready'];
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can change a purchase order' using errcode = '42501';
  end if;
  select * into v_o from public.supply_orders where id = p_order_id for update;
  if not found then raise exception 'Purchase order not found' using errcode = 'P0002'; end if;

  if p_action = 'submit' then
    if v_o.status <> 'draft' then raise exception 'Only a draft can be sent for approval' using errcode = 'P0001'; end if;
    if not exists (select 1 from public.supply_order_lines where order_id = p_order_id) then
      raise exception 'Add at least one product' using errcode = 'P0001';
    end if;
    if v_o.currency <> 'INR' and (v_o.exchange_rate is null or v_o.rate_date is null) then
      raise exception 'Enter the exchange rate and its date before sending for approval' using errcode = 'P0001';
    end if;
    if v_o.warehouse_id is null then raise exception 'Choose where the goods will be received' using errcode = 'P0001'; end if;
    update public.supply_orders set status = 'pending_approval', submitted_by = auth.uid(), submitted_at = now() where id = p_order_id;
    v_next := 'pending_approval';
  elsif p_action = 'approve' then
    if v_o.status <> 'pending_approval' then raise exception 'This order is not waiting for approval' using errcode = 'P0001'; end if;
    if v_o.submitted_by = auth.uid() and not public.has_role('super_admin') then
      raise exception 'Someone else must approve an order you sent for approval' using errcode = '42501', hint = 'SAME_PERSON';
    end if;
    update public.supply_orders set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_order_id;
    v_next := 'approved';
  elsif p_action = 'reject' then
    if v_o.status <> 'pending_approval' then raise exception 'This order is not waiting for approval' using errcode = 'P0001'; end if;
    if coalesce(trim(p_note), '') = '' then raise exception 'Write why it is sent back' using errcode = 'P0001'; end if;
    update public.supply_orders set status = 'draft', submitted_by = null, submitted_at = null where id = p_order_id;
    v_next := 'draft';
  elsif p_action in ('ordered', 'in_production', 'ready') then
    if array_position(v_rank, v_o.status) is null then
      raise exception 'The order must be approved first' using errcode = 'P0001';
    end if;
    if array_position(v_rank, p_action) <= array_position(v_rank, v_o.status) then
      raise exception 'The order is already past that step' using errcode = 'P0001';
    end if;
    update public.supply_orders set status = p_action where id = p_order_id;
    v_next := p_action;
  elsif p_action = 'reopen' then
    if not public.has_role('super_admin') then raise exception 'Only a Super Admin can reopen an approved order' using errcode = '42501'; end if;
    if array_position(v_rank, v_o.status) is null then raise exception 'Only an approved order can be reopened' using errcode = 'P0001'; end if;
    if exists (select 1 from public.goods_receipts where order_id = p_order_id) then
      raise exception 'Goods have been received against this order' using errcode = 'P0001';
    end if;
    if coalesce(trim(p_note), '') = '' then raise exception 'Write why it is reopened' using errcode = 'P0001'; end if;
    update public.supply_orders set status = 'draft', submitted_by = null, submitted_at = null, approved_by = null, approved_at = null
     where id = p_order_id;
    v_next := 'draft';
  else
    raise exception 'Unknown step' using errcode = 'P0001';
  end if;

  perform public.supply_order_event(p_order_id, v_next, coalesce(nullif(trim(p_note), ''), initcap(replace(p_action, '_', ' '))));
end $$;
revoke all on function public.move_supply_order(uuid, text, text) from public, anon;
grant execute on function public.move_supply_order(uuid, text, text) to authenticated;

create or replace function public.cancel_supply_order(p_order_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_o public.supply_orders%rowtype;
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can cancel a purchase order' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter a reason' using errcode = 'P0001'; end if;
  select * into v_o from public.supply_orders where id = p_order_id for update;
  if not found then raise exception 'Purchase order not found' using errcode = 'P0002'; end if;
  if v_o.status in ('cancelled', 'closed', 'received') then raise exception 'This order cannot be cancelled' using errcode = 'P0001'; end if;
  if exists (select 1 from public.goods_receipts where order_id = p_order_id) then
    raise exception 'Goods have been received against this order: close it instead' using errcode = 'P0001';
  end if;
  update public.supply_orders set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = trim(p_reason)
   where id = p_order_id;
  perform public.supply_order_event(p_order_id, 'cancelled', trim(p_reason));
end $$;
revoke all on function public.cancel_supply_order(uuid, text) from public, anon;
grant execute on function public.cancel_supply_order(uuid, text) to authenticated;

-- Close a partly received order: what was not received is written off as short.
create or replace function public.close_supply_order(p_order_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare v_o public.supply_orders%rowtype;
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can close a purchase order' using errcode = '42501';
  end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Write why the order is closed' using errcode = 'P0001'; end if;
  select * into v_o from public.supply_orders where id = p_order_id for update;
  if not found then raise exception 'Purchase order not found' using errcode = 'P0002'; end if;
  if v_o.status not in ('partly_received', 'received') then
    raise exception 'Only a received or partly received order can be closed' using errcode = 'P0001';
  end if;
  update public.supply_order_lines
     set short_qty = greatest(qty - received_qty, short_qty)
   where order_id = p_order_id;
  update public.supply_orders set status = 'closed' where id = p_order_id;
  perform public.supply_order_event(p_order_id, 'closed', trim(p_note));
end $$;
revoke all on function public.close_supply_order(uuid, text) from public, anon;
grant execute on function public.close_supply_order(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Functions: goods receipt and QC
-- -----------------------------------------------------------------------------
-- The site's Rejected warehouse (same site as p_warehouse_id).
create or replace function public.site_rejected_warehouse(p_warehouse_id uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select r.id from public.warehouses w
    join public.warehouses r on r.purpose = 'rejected' and r.is_active
                            and coalesce(r.site, '') = coalesce(w.site, '')
   where w.id = p_warehouse_id
   order by r.created_at limit 1
$$;
revoke all on function public.site_rejected_warehouse(uuid) from public, anon, authenticated;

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

-- QC on one receipt line: accepted units move to p_target_warehouse_id
-- (saleable or production), rejected units to the site's Rejected warehouse.
-- The batch cost becomes the product's cost price.
create or replace function public.qc_receipt_line(
  p_line_id uuid, p_accepted numeric, p_rejected numeric, p_target_warehouse_id uuid, p_note text default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_l      public.goods_receipt_lines%rowtype;
  v_r      public.goods_receipts%rowtype;
  v_b      public.stock_batches%rowtype;
  v_target public.warehouses%rowtype;
  v_rej    uuid;
  v_acc    numeric := round(coalesce(p_accepted, 0), 3);
  v_rjt    numeric := round(coalesce(p_rejected, 0), 3);
  v_grp    uuid;
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager', 'warehouse') then
    raise exception 'Not allowed to record QC' using errcode = '42501';
  end if;
  select * into v_l from public.goods_receipt_lines where id = p_line_id for update;
  if not found then raise exception 'Receipt line not found' using errcode = 'P0002'; end if;
  if v_l.qc_status <> 'pending' then raise exception 'QC is already recorded for this line' using errcode = 'P0001'; end if;
  if v_acc < 0 or v_rjt < 0 then raise exception 'Quantities cannot be negative' using errcode = 'P0001'; end if;
  if v_acc + v_rjt <> v_l.received_qty - v_l.damaged_qty then
    raise exception 'Accepted and rejected must add up to % (received less damaged)', trim_scale(v_l.received_qty - v_l.damaged_qty)
      using errcode = 'P0001', hint = 'QC_TOTAL';
  end if;
  if v_rjt > 0 and coalesce(trim(p_note), '') = '' then raise exception 'Write why units were rejected' using errcode = 'P0001'; end if;
  select * into v_r from public.goods_receipts where id = v_l.receipt_id;
  select * into v_b from public.stock_batches where id = v_l.batch_id;

  if v_acc > 0 then
    select * into v_target from public.warehouses where id = p_target_warehouse_id and is_active;
    if not found then raise exception 'Choose where accepted units go' using errcode = 'P0001'; end if;
    if v_target.purpose is not null and v_target.purpose <> 'production' then
      raise exception 'Accepted units go to a saleable or production warehouse' using errcode = 'P0001', hint = 'BAD_TARGET';
    end if;
    v_grp := gen_random_uuid();
    insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type, reference_id,
                                        reference_no, reason, batch_id, transfer_group, movement_date, created_by)
    values (v_l.product_id, v_r.warehouse_id, 'transfer_out', -v_acc, v_b.unit_cost, 'qc', v_l.id, v_r.grn_no,
            'QC passed · ' || v_r.grn_no, v_l.batch_id, v_grp, v_today, auth.uid()),
           (v_l.product_id, v_target.id, 'transfer_in', v_acc, v_b.unit_cost, 'qc', v_l.id, v_r.grn_no,
            'QC passed · ' || v_r.grn_no, v_l.batch_id, v_grp, v_today, auth.uid());
  end if;
  if v_rjt > 0 then
    v_rej := public.site_rejected_warehouse(v_r.warehouse_id);
    if v_rej is null then
      raise exception 'Add a Rejected warehouse for this site first' using errcode = 'P0001', hint = 'NO_REJECTED';
    end if;
    v_grp := gen_random_uuid();
    insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost, reference_type, reference_id,
                                        reference_no, reason, batch_id, transfer_group, movement_date, created_by)
    values (v_l.product_id, v_r.warehouse_id, 'transfer_out', -v_rjt, v_b.unit_cost, 'qc', v_l.id, v_r.grn_no,
            'QC rejected · ' || v_r.grn_no, v_l.batch_id, v_grp, v_today, auth.uid()),
           (v_l.product_id, v_rej, 'transfer_in', v_rjt, v_b.unit_cost, 'qc', v_l.id, v_r.grn_no,
            'QC rejected · ' || v_r.grn_no, v_l.batch_id, v_grp, v_today, auth.uid());
  end if;

  update public.goods_receipt_lines
     set qc_status = 'done', accepted_qty = v_acc, rejected_qty = v_rjt,
         qc_warehouse_id = case when v_acc > 0 then p_target_warehouse_id end,
         qc_note = nullif(trim(p_note), ''), qc_by = auth.uid(), qc_at = now()
   where id = p_line_id;

  if v_acc > 0 then
    update public.products
       set purchase_cost = case when purchase_cost_mode = 'inclusive' then round(v_b.unit_cost * (1 + gst_rate / 100), 2)
                                else round(v_b.unit_cost, 2) end
     where id = v_l.product_id;
  end if;
end $$;
revoke all on function public.qc_receipt_line(uuid, numeric, numeric, uuid, text) from public, anon;
grant execute on function public.qc_receipt_line(uuid, numeric, numeric, uuid, text) to authenticated;

-- Stock of each batch, per warehouse (office and warehouse staff).
create or replace view public.batch_stock with (security_invoker = true) as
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

-- -----------------------------------------------------------------------------
-- Owners: every owner-rights function sits inside the fence
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.supply_chain_on() owner to app_definer;
alter function public.require_supply_chain() owner to app_definer;
alter function public.order_line_sellable_guard() owner to app_definer;
alter function public.dispatch_warehouse_guard() owner to app_definer;
alter function public.product_available(uuid) owner to app_definer;
alter function public.save_exchange_rate(text, date, numeric, text) owner to app_definer;
alter function public.supply_order_event(uuid, text, text) owner to app_definer;
alter function public.supply_order_totals(uuid) owner to app_definer;
alter function public.save_supply_order(uuid, uuid, text, numeric, date, text, uuid, date, date, date, date, text, numeric, text, jsonb) owner to app_definer;
alter function public.move_supply_order(uuid, text, text) owner to app_definer;
alter function public.cancel_supply_order(uuid, text) owner to app_definer;
alter function public.close_supply_order(uuid, text) owner to app_definer;
alter function public.site_rejected_warehouse(uuid) owner to app_definer;
alter function public.receive_supply_order(uuid, uuid, date, text, text, text, jsonb) owner to app_definer;
alter function public.qc_receipt_line(uuid, numeric, numeric, uuid, text) owner to app_definer;
revoke create on schema public from app_definer;

-- -----------------------------------------------------------------------------
-- Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0055 check failed: owner-rights function outside the fence';
  end if;
  if exists (select 1 from public.company_settings where supply_chain is not null)
     or exists (select 1 from public.products where item_type is not null)
     or exists (select 1 from public.warehouses where purpose is not null or site is not null) then
    raise exception '0055 check failed: existing businesses must keep their settings';
  end if;
  if exists (select 1 from public.stock_movements where batch_id is not null) then
    raise exception '0055 check failed: existing stock has no batches';
  end if;
end $$;
