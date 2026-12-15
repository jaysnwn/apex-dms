-- =============================================================================
-- Packaging development (0059)
--
-- Asked by Jay 15 Dec 2026 ("I want a dedicated page for packaging
-- development"): one project per product, every packaging piece of it with its
-- specs, design versions with uploaded artwork, review and approval, printer
-- quotes, proofs / samples, and the approved design flowing into the purchase
-- order. Only for a business with the supply chain switched on; Apex is not
-- touched.
--
--   1. packaging_projects: one per finished product (e.g. "65W charger").
--   2. packaging_items: the pieces of a project (box, insert, manual, sticker,
--      sleeve, master carton…), each with its specs and its own packaging
--      product (item type "packaging"), which is what a purchase order buys.
--      Adding a piece without choosing a product creates that product.
--   3. packaging_versions: v1, v2… of a piece's design.
--        draft -> in_review -> approved            (the one design to print)
--                          -> changes_requested    (make a new version)
--        draft -> discarded;  in_review -> draft (withdrawn)
--      Approving a version supersedes the one approved before. Files can only
--      be added to a draft, so an approved design never changes. The person
--      who sent a version for review cannot approve it (a Super Admin can).
--   4. packaging_files: artwork, dieline, mockup and photo files (private, on
--      Cloudinary; the database keeps the path) of a version or a sample.
--   5. packaging_quotes: printer quotes (quantity, price, MOQ, lead time); one
--      can be chosen per piece.
--   6. packaging_samples: digital proofs and physical samples of a version,
--      approved or rejected.
--   7. packaging_events: the history of a project and its pieces, comments
--      included.
--   8. supply_order_lines.packaging_version_id: a purchase order line for a
--      piece's product carries the design it is printed from: the approved
--      version. A piece with no approved design cannot be ordered.
--
-- Super Admin and Manager make and approve; Warehouse sees designs, files and
-- samples (to check printed goods when they arrive) but not quotes; Billing
-- and salesmen see nothing.
--
-- Rollback: supabase/rollback/20261215000059_to_0058_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1–7. Tables
-- -----------------------------------------------------------------------------
create table public.packaging_projects (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id),
  project_no    text not null,
  product_id    uuid not null,
  name          text not null check (length(trim(name)) between 1 and 120),
  brief         text check (brief is null or length(brief) <= 4000),
  target_date   date,
  status        text not null default 'active' check (status in ('active', 'on_hold', 'done', 'cancelled')),
  notes         text check (notes is null or length(notes) <= 2000),
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, project_no),
  unique (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id)
);
create unique index packaging_projects_product_key on public.packaging_projects (product_id) where status <> 'cancelled';
create trigger packaging_projects_updated_at before update on public.packaging_projects
  for each row execute function public.set_updated_at();
comment on table public.packaging_projects is 'Packaging development of one finished product.';

create table public.packaging_items (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id),
  project_id     uuid not null,
  kind           text not null check (kind in ('box', 'insert', 'manual', 'sticker', 'sleeve', 'carton', 'pouch', 'card', 'other')),
  name           text not null check (length(trim(name)) between 1 and 80),
  product_id     uuid not null,
  qty_per_unit   numeric(10,4) not null default 1 check (qty_per_unit > 0),
  length_mm      numeric(8,1) check (length_mm is null or length_mm > 0),
  width_mm       numeric(8,1) check (width_mm is null or width_mm > 0),
  height_mm      numeric(8,1) check (height_mm is null or height_mm > 0),
  material       text check (material is null or length(material) <= 120),
  gsm            integer check (gsm is null or gsm between 20 and 2000),
  printing       text check (printing is null or length(printing) <= 120),
  finish         text check (finish is null or length(finish) <= 200),
  print_text     text check (print_text is null or length(print_text) <= 2000),
  spec_notes     text check (spec_notes is null or length(spec_notes) <= 2000),
  sort_order     integer not null default 0,
  status         text not null default 'active' check (status in ('active', 'dropped')),
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, project_id) references public.packaging_projects (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id)
);
create index packaging_items_project_idx on public.packaging_items (project_id, sort_order);
create unique index packaging_items_product_key on public.packaging_items (product_id) where status = 'active';
create trigger packaging_items_updated_at before update on public.packaging_items
  for each row execute function public.set_updated_at();
comment on column public.packaging_items.qty_per_unit is 'How many of this piece one finished unit uses (a master carton of 20: 0.05).';
comment on column public.packaging_items.print_text is 'Text that must be printed: MRP block, address, barcode, warnings.';

create table public.packaging_versions (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id),
  item_id        uuid not null,
  version_no     integer not null check (version_no > 0),
  status         text not null default 'draft'
                   check (status in ('draft', 'in_review', 'approved', 'changes_requested', 'superseded', 'discarded')),
  summary        text check (summary is null or length(summary) <= 1000),
  submitted_by   uuid,
  submitted_at   timestamptz,
  decided_by     uuid,
  decided_at     timestamptz,
  decision_note  text,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  unique (tenant_id, id),
  unique (item_id, version_no),
  foreign key (tenant_id, item_id) references public.packaging_items (tenant_id, id)
);
create unique index packaging_versions_approved_key on public.packaging_versions (item_id) where status = 'approved';
create unique index packaging_versions_open_key on public.packaging_versions (item_id) where status in ('draft', 'in_review');
comment on table public.packaging_versions is 'Design versions of a packaging piece; one approved at a time.';

create table public.packaging_samples (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id),
  item_id      uuid not null,
  version_id   uuid not null,
  kind         text not null check (kind in ('digital_proof', 'physical_sample')),
  supplier_id  uuid,
  received_on  date,
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  notes        text check (notes is null or length(notes) <= 1000),
  decided_by   uuid,
  decided_at   timestamptz,
  decision_note text,
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, item_id) references public.packaging_items (tenant_id, id),
  foreign key (tenant_id, version_id) references public.packaging_versions (tenant_id, id),
  foreign key (tenant_id, supplier_id) references public.suppliers (tenant_id, id)
);
create index packaging_samples_item_idx on public.packaging_samples (item_id, created_at desc);

create table public.packaging_files (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id),
  item_id       uuid not null,
  version_id    uuid,
  sample_id     uuid,
  kind          text not null default 'artwork' check (kind in ('artwork', 'dieline', 'mockup', 'photo', 'other')),
  path          text not null check (length(path) <= 300),
  file_name     text not null check (length(file_name) between 1 and 200),
  content_type  text,
  size_bytes    bigint check (size_bytes is null or size_bytes >= 0),
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (path),
  foreign key (tenant_id, item_id) references public.packaging_items (tenant_id, id),
  foreign key (tenant_id, version_id) references public.packaging_versions (tenant_id, id),
  foreign key (tenant_id, sample_id) references public.packaging_samples (tenant_id, id),
  check ((version_id is null) <> (sample_id is null))
);
create index packaging_files_version_idx on public.packaging_files (version_id) where version_id is not null;
create index packaging_files_sample_idx on public.packaging_files (sample_id) where sample_id is not null;

create table public.packaging_quotes (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id),
  item_id      uuid not null,
  supplier_id  uuid not null,
  quote_date   date not null,
  currency     char(3) not null default 'INR' check (currency in ('INR', 'CNY', 'USD')),
  qty          numeric(12,3) not null check (qty > 0),
  unit_price   numeric(14,4) not null check (unit_price >= 0),
  moq          numeric(12,3) check (moq is null or moq > 0),
  lead_days    integer check (lead_days is null or lead_days between 0 and 365),
  valid_until  date,
  notes        text check (notes is null or length(notes) <= 1000),
  is_chosen    boolean not null default false,
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, item_id) references public.packaging_items (tenant_id, id),
  foreign key (tenant_id, supplier_id) references public.suppliers (tenant_id, id),
  check (valid_until is null or valid_until >= quote_date)
);
create index packaging_quotes_item_idx on public.packaging_quotes (item_id, quote_date desc);
create unique index packaging_quotes_chosen_key on public.packaging_quotes (item_id) where is_chosen;

create table public.packaging_events (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id),
  project_id  uuid not null,
  item_id     uuid,
  version_id  uuid,
  sample_id   uuid,
  action      text not null,
  note        text check (note is null or length(note) <= 2000),
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, project_id) references public.packaging_projects (tenant_id, id),
  foreign key (tenant_id, item_id) references public.packaging_items (tenant_id, id),
  foreign key (tenant_id, version_id) references public.packaging_versions (tenant_id, id),
  foreign key (tenant_id, sample_id) references public.packaging_samples (tenant_id, id)
);
create index packaging_events_project_idx on public.packaging_events (project_id, created_at desc);
create index packaging_events_item_idx on public.packaging_events (item_id, created_at desc) where item_id is not null;

-- 8. The design a purchase order line is printed from.
alter table public.supply_order_lines add column packaging_version_id uuid;
alter table public.supply_order_lines
  add constraint supply_order_lines_packaging_version_fkey
  foreign key (tenant_id, packaging_version_id) references public.packaging_versions (tenant_id, id);
create index supply_order_lines_packaging_version_idx on public.supply_order_lines (packaging_version_id)
  where packaging_version_id is not null;
comment on column public.supply_order_lines.packaging_version_id is 'Packaging design printed on this line (the approved version when the line was saved).';

-- -----------------------------------------------------------------------------
-- Tenant stamping, audit, row-level security
--   designs, files, samples, history: office + warehouse
--   quotes: office only
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['packaging_projects', 'packaging_items', 'packaging_versions', 'packaging_samples',
                           'packaging_files', 'packaging_quotes', 'packaging_events'] loop
    execute format('create trigger aa_tenant_stamp before insert or update of tenant_id on public.%I
                      for each row execute function public.tenant_stamp()', t);
    execute format('create trigger %I after insert or delete or update on public.%I
                      for each row execute function public.audit_row()', t || '_audit', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy definer_tenant_fence on public.%I for all to app_definer
                      using (tenant_id = (select public.current_tenant_id()))
                      with check (tenant_id = (select public.current_tenant_id()))', t);
    if t = 'packaging_quotes' then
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

-- -----------------------------------------------------------------------------
-- Where each piece stands (security_invoker: what the reader may see)
-- -----------------------------------------------------------------------------
create view public.packaging_item_status with (security_invoker = true) as
select i.id as item_id, i.project_id, i.kind, i.name, i.product_id, i.qty_per_unit, i.status, i.sort_order,
       p.sku, p.name as product_name,
       av.id as approved_version_id, av.version_no as approved_version_no, av.decided_at as approved_at,
       lv.id as latest_version_id, lv.version_no as latest_version_no, lv.status as latest_version_status,
       s.status as sample_status, s.kind as sample_kind,
       coalesce(o.ordered_qty, 0) as ordered_qty, o.last_po_no, o.last_order_id,
       case when i.status = 'dropped' then 'dropped'
            when coalesce(o.ordered_qty, 0) > 0 and av.id is not null and o.has_current then 'ordered'
            when av.id is not null and s.status = 'approved' then 'ready'
            when av.id is not null then 'approved'
            when lv.status = 'in_review' then 'in_review'
            when lv.status = 'changes_requested' then 'changes'
            when lv.id is not null then 'design'
            else 'not_started' end as stage
  from public.packaging_items i
  join public.products p on p.id = i.product_id
  left join public.packaging_versions av on av.item_id = i.id and av.status = 'approved'
  left join lateral (select v.id, v.version_no, v.status from public.packaging_versions v
                      where v.item_id = i.id and v.status <> 'discarded'
                      order by v.version_no desc limit 1) lv on true
  left join lateral (select sm.status, sm.kind from public.packaging_samples sm
                      where sm.item_id = i.id and sm.version_id = av.id
                      order by (sm.status = 'approved') desc, sm.created_at desc limit 1) s on true
  left join lateral (select sum(l.qty) as ordered_qty,
                            (array_agg(so.po_no order by so.order_date desc, so.created_at desc))[1] as last_po_no,
                            (array_agg(so.id order by so.order_date desc, so.created_at desc))[1] as last_order_id,
                            bool_or(l.packaging_version_id = av.id) as has_current
                       from public.supply_order_lines l
                       join public.supply_orders so on so.id = l.order_id
                      where l.product_id = i.product_id and so.status not in ('draft', 'cancelled')) o on true;
revoke all on public.packaging_item_status from public, anon, authenticated;
grant select on public.packaging_item_status to authenticated;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create or replace function public.require_packaging_office()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can work on packaging' using errcode = '42501';
  end if;
end $$;
revoke all on function public.require_packaging_office() from public, anon, authenticated;

create or replace function public.packaging_event(
  p_project_id uuid, p_item_id uuid, p_version_id uuid, p_sample_id uuid, p_action text, p_note text
) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.packaging_events (project_id, item_id, version_id, sample_id, action, note)
  values (p_project_id, p_item_id, p_version_id, p_sample_id, p_action, nullif(trim(p_note), ''));
end $$;
revoke all on function public.packaging_event(uuid, uuid, uuid, uuid, text, text) from public, anon, authenticated;

-- An item that can still be worked on (its project neither done nor cancelled).
create or replace function public.packaging_open_item(p_item_id uuid)
returns public.packaging_items language plpgsql security definer set search_path = public as $$
declare v_i public.packaging_items%rowtype; v_st text;
begin
  select * into v_i from public.packaging_items where id = p_item_id for update;
  if not found then raise exception 'Packaging piece not found' using errcode = 'P0002'; end if;
  if v_i.status <> 'active' then raise exception 'This piece was dropped. Bring it back first.' using errcode = 'P0001'; end if;
  select status into v_st from public.packaging_projects where id = v_i.project_id;
  if v_st in ('done', 'cancelled') then
    raise exception 'The project is %. Reopen it first.', case v_st when 'done' then 'done' else 'cancelled' end using errcode = 'P0001';
  end if;
  return v_i;
end $$;
revoke all on function public.packaging_open_item(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Projects
-- -----------------------------------------------------------------------------
create or replace function public.save_packaging_project(
  p_project_id uuid, p_product_id uuid, p_name text, p_brief text, p_target_date date, p_notes text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_project_id; v_p public.packaging_projects%rowtype; v_type text;
begin
  perform public.require_packaging_office();
  select item_type into v_type from public.products where id = p_product_id;
  if not found then raise exception 'Choose the product' using errcode = 'P0001'; end if;
  if v_type is not null then raise exception 'Choose a finished product (the one that is sold)' using errcode = 'P0001'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Enter a name' using errcode = 'P0001'; end if;

  if v_id is null then
    if exists (select 1 from public.packaging_projects where product_id = p_product_id and status <> 'cancelled') then
      raise exception 'This product already has a packaging project' using errcode = 'P0001', hint = 'DUPLICATE';
    end if;
    insert into public.packaging_projects (project_no, product_id, name, brief, target_date, notes)
    values (public.next_document_number('PKG', (now() at time zone 'Asia/Kolkata')::date), p_product_id, trim(p_name),
            nullif(trim(p_brief), ''), p_target_date, nullif(trim(p_notes), ''))
    returning id into v_id;
    perform public.packaging_event(v_id, null, null, null, 'created', null);
  else
    select * into v_p from public.packaging_projects where id = v_id for update;
    if not found then raise exception 'Packaging project not found' using errcode = 'P0002'; end if;
    if v_p.product_id <> p_product_id then
      if exists (select 1 from public.packaging_items where project_id = v_id) then
        raise exception 'The product cannot change once pieces are added' using errcode = 'P0001';
      end if;
      if exists (select 1 from public.packaging_projects where product_id = p_product_id and status <> 'cancelled' and id <> v_id) then
        raise exception 'This product already has a packaging project' using errcode = 'P0001', hint = 'DUPLICATE';
      end if;
    end if;
    update public.packaging_projects
       set product_id = p_product_id, name = trim(p_name), brief = nullif(trim(p_brief), ''),
           target_date = p_target_date, notes = nullif(trim(p_notes), '')
     where id = v_id;
    perform public.packaging_event(v_id, null, null, null, 'edited', null);
  end if;
  return v_id;
end $$;
revoke all on function public.save_packaging_project(uuid, uuid, text, text, date, text) from public, anon;
grant execute on function public.save_packaging_project(uuid, uuid, text, text, date, text) to authenticated;

create or replace function public.set_packaging_project_status(p_project_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_p public.packaging_projects%rowtype;
begin
  perform public.require_packaging_office();
  if p_status not in ('active', 'on_hold', 'done', 'cancelled') then raise exception 'Unknown status' using errcode = 'P0001'; end if;
  select * into v_p from public.packaging_projects where id = p_project_id for update;
  if not found then raise exception 'Packaging project not found' using errcode = 'P0002'; end if;
  if v_p.status = p_status then return; end if;
  if p_status = 'cancelled' and length(trim(coalesce(p_note, ''))) = 0 then
    raise exception 'Say why the project is cancelled' using errcode = 'P0001';
  end if;
  if v_p.status = 'cancelled' and exists (select 1 from public.packaging_projects
                                           where product_id = v_p.product_id and status <> 'cancelled' and id <> v_p.id) then
    raise exception 'This product has another packaging project now' using errcode = 'P0001';
  end if;
  update public.packaging_projects set status = p_status where id = p_project_id;
  perform public.packaging_event(p_project_id, null, null, null, 'status:' || p_status, p_note);
end $$;
revoke all on function public.set_packaging_project_status(uuid, text, text) from public, anon;
grant execute on function public.set_packaging_project_status(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Pieces
-- -----------------------------------------------------------------------------
-- p_product_id null on a new piece: a packaging product is made for it, in the
-- finished product's brand, SKU "<product SKU>-<KIND>" (-2, -3… when taken).
-- p_specs: {"length_mm","width_mm","height_mm","material","gsm","printing",
--           "finish","print_text","spec_notes"}
create or replace function public.save_packaging_item(
  p_item_id uuid, p_project_id uuid, p_kind text, p_name text, p_qty_per_unit numeric, p_product_id uuid, p_specs jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id     uuid := p_item_id;
  v_i      public.packaging_items%rowtype;
  v_proj   public.packaging_projects%rowtype;
  v_fin    public.products%rowtype;
  v_prod   uuid := p_product_id;
  v_type   text;
  v_sku    text;
  v_try    text;
  v_n      integer := 1;
  v_specs  jsonb := coalesce(p_specs, '{}'::jsonb);
  v_name   text := trim(coalesce(p_name, ''));
  v_pname  text;
begin
  perform public.require_packaging_office();
  if p_kind not in ('box', 'insert', 'manual', 'sticker', 'sleeve', 'carton', 'pouch', 'card', 'other') then
    raise exception 'Choose what kind of piece it is' using errcode = 'P0001';
  end if;
  if length(v_name) = 0 then raise exception 'Enter a name' using errcode = 'P0001'; end if;
  if coalesce(p_qty_per_unit, 0) <= 0 then raise exception 'Enter how many one product uses' using errcode = 'P0001'; end if;
  if jsonb_typeof(v_specs) <> 'object' then raise exception 'Bad specs' using errcode = 'P0001'; end if;

  if v_id is not null then
    select * into v_i from public.packaging_items where id = v_id for update;
    if not found then raise exception 'Packaging piece not found' using errcode = 'P0002'; end if;
    p_project_id := v_i.project_id;
    v_prod := coalesce(p_product_id, v_i.product_id);
  end if;
  select * into v_proj from public.packaging_projects where id = p_project_id;
  if not found then raise exception 'Packaging project not found' using errcode = 'P0002'; end if;
  if v_proj.status in ('done', 'cancelled') then raise exception 'The project is closed. Reopen it first.' using errcode = 'P0001'; end if;

  if v_prod is not null then
    select item_type into v_type from public.products where id = v_prod and is_active;
    if not found then raise exception 'Choose an active product for this piece' using errcode = 'P0001'; end if;
    if v_type is distinct from 'packaging' then
      raise exception 'Choose a product of type packaging' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.packaging_items where product_id = v_prod and status = 'active' and id is distinct from v_id) then
      raise exception 'That product is already a piece of another packaging project' using errcode = 'P0001', hint = 'DUPLICATE';
    end if;
    if v_id is not null and v_prod <> v_i.product_id and exists (
         select 1 from public.supply_order_lines l join public.packaging_versions pv on pv.id = l.packaging_version_id
          where pv.item_id = v_id) then
      raise exception 'This piece is on purchase orders: its product cannot change' using errcode = 'P0001';
    end if;
  else
    select * into v_fin from public.products where id = v_proj.product_id;
    v_sku := upper(left(v_fin.sku, 40)) || '-' || upper(case p_kind when 'insert' then 'INS' when 'sticker' then 'STK'
                                                            when 'carton' then 'CTN' when 'manual' then 'MAN'
                                                            when 'sleeve' then 'SLV' when 'pouch' then 'PCH'
                                                            when 'card' then 'CRD' when 'box' then 'BOX' else 'PKG' end);
    v_try := v_sku;
    while exists (select 1 from public.products where brand_id = v_fin.brand_id and lower(sku) = lower(v_try)) loop
      v_n := v_n + 1;
      v_try := v_sku || '-' || v_n;
    end loop;
    v_pname := left(v_fin.name, 110) || ' – ' || v_name;
    insert into public.products (brand_id, name, sku, unit_code, gst_rate, purchase_cost, purchase_cost_mode,
                                 retailer_price, mrp, item_type, description)
    values (v_fin.brand_id, left(v_pname, 200), v_try, 'PCS', 18, 0, 'exclusive', 0, 0, 'packaging',
            'Packaging of ' || v_fin.name || ' (made by packaging development ' || v_proj.project_no || ')')
    returning id into v_prod;
  end if;

  if v_id is null then
    insert into public.packaging_items (project_id, kind, name, product_id, qty_per_unit, sort_order)
    values (p_project_id, p_kind, v_name, v_prod, round(p_qty_per_unit, 4),
            coalesce((select max(sort_order) + 1 from public.packaging_items where project_id = p_project_id), 0))
    returning id into v_id;
    perform public.packaging_event(p_project_id, v_id, null, null, 'item_added', v_name);
  else
    perform public.packaging_event(p_project_id, v_id, null, null, 'item_edited', null);
  end if;

  update public.packaging_items
     set kind = p_kind, name = v_name, product_id = v_prod, qty_per_unit = round(p_qty_per_unit, 4),
         length_mm = nullif(v_specs ->> 'length_mm', '')::numeric,
         width_mm = nullif(v_specs ->> 'width_mm', '')::numeric,
         height_mm = nullif(v_specs ->> 'height_mm', '')::numeric,
         material = nullif(trim(v_specs ->> 'material'), ''),
         gsm = nullif(v_specs ->> 'gsm', '')::integer,
         printing = nullif(trim(v_specs ->> 'printing'), ''),
         finish = nullif(trim(v_specs ->> 'finish'), ''),
         print_text = nullif(trim(v_specs ->> 'print_text'), ''),
         spec_notes = nullif(trim(v_specs ->> 'spec_notes'), '')
   where id = v_id;
  return v_id;
end $$;
revoke all on function public.save_packaging_item(uuid, uuid, text, text, numeric, uuid, jsonb) from public, anon;
grant execute on function public.save_packaging_item(uuid, uuid, text, text, numeric, uuid, jsonb) to authenticated;

create or replace function public.set_packaging_item_status(p_item_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_i public.packaging_items%rowtype;
begin
  perform public.require_packaging_office();
  if p_status not in ('active', 'dropped') then raise exception 'Unknown status' using errcode = 'P0001'; end if;
  select * into v_i from public.packaging_items where id = p_item_id for update;
  if not found then raise exception 'Packaging piece not found' using errcode = 'P0002'; end if;
  if v_i.status = p_status then return; end if;
  if p_status = 'dropped' and length(trim(coalesce(p_note, ''))) = 0 then
    raise exception 'Say why the piece is dropped' using errcode = 'P0001';
  end if;
  if p_status = 'active' and exists (select 1 from public.packaging_items where product_id = v_i.product_id and status = 'active') then
    raise exception 'Its product is used by another piece now' using errcode = 'P0001';
  end if;
  update public.packaging_items set status = p_status where id = p_item_id;
  perform public.packaging_event(v_i.project_id, p_item_id, null, null, case p_status when 'dropped' then 'item_dropped' else 'item_restored' end, p_note);
end $$;
revoke all on function public.set_packaging_item_status(uuid, text, text) from public, anon;
grant execute on function public.set_packaging_item_status(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Design versions
-- -----------------------------------------------------------------------------
create or replace function public.new_packaging_version(p_item_id uuid, p_summary text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_i public.packaging_items%rowtype; v_id uuid; v_no integer;
begin
  perform public.require_packaging_office();
  v_i := public.packaging_open_item(p_item_id);
  if exists (select 1 from public.packaging_versions where item_id = p_item_id and status in ('draft', 'in_review')) then
    raise exception 'A version of this piece is still in progress: finish or discard it first' using errcode = 'P0001', hint = 'OPEN_VERSION';
  end if;
  select coalesce(max(version_no), 0) + 1 into v_no from public.packaging_versions where item_id = p_item_id;
  insert into public.packaging_versions (item_id, version_no, summary)
  values (p_item_id, v_no, nullif(trim(p_summary), '')) returning id into v_id;
  perform public.packaging_event(v_i.project_id, p_item_id, v_id, null, 'version_created', p_summary);
  return v_id;
end $$;
revoke all on function public.new_packaging_version(uuid, text) from public, anon;
grant execute on function public.new_packaging_version(uuid, text) to authenticated;

-- submit / withdraw / approve / changes / discard
create or replace function public.move_packaging_version(p_version_id uuid, p_action text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_v public.packaging_versions%rowtype; v_i public.packaging_items%rowtype; v_me uuid := auth.uid(); v_old uuid;
begin
  perform public.require_packaging_office();
  select * into v_v from public.packaging_versions where id = p_version_id for update;
  if not found then raise exception 'Design version not found' using errcode = 'P0002'; end if;
  v_i := public.packaging_open_item(v_v.item_id);

  if p_action = 'submit' then
    if v_v.status <> 'draft' then raise exception 'Only a draft can be sent for review' using errcode = 'P0001'; end if;
    if not exists (select 1 from public.packaging_files where version_id = p_version_id) then
      raise exception 'Upload the design file first' using errcode = 'P0001', hint = 'NO_FILES';
    end if;
    update public.packaging_versions set status = 'in_review', submitted_by = v_me, submitted_at = now() where id = p_version_id;
  elsif p_action = 'withdraw' then
    if v_v.status <> 'in_review' then raise exception 'Only a version in review can be taken back' using errcode = 'P0001'; end if;
    if v_v.submitted_by is distinct from v_me and not public.has_role('super_admin') then
      raise exception 'Only the person who sent it, or a Super Admin, can take it back' using errcode = '42501';
    end if;
    update public.packaging_versions set status = 'draft', submitted_by = null, submitted_at = null where id = p_version_id;
  elsif p_action in ('approve', 'changes') then
    if v_v.status <> 'in_review' then raise exception 'Only a version in review can be decided' using errcode = 'P0001'; end if;
    if v_v.submitted_by = v_me and not public.has_role('super_admin') then
      raise exception 'Someone else must review the design you sent' using errcode = '42501', hint = 'OWN_SUBMISSION';
    end if;
    if p_action = 'changes' and length(trim(coalesce(p_note, ''))) = 0 then
      raise exception 'Say what has to change' using errcode = 'P0001';
    end if;
    if p_action = 'approve' then
      select id into v_old from public.packaging_versions where item_id = v_v.item_id and status = 'approved' for update;
      if v_old is not null then
        update public.packaging_versions set status = 'superseded' where id = v_old;
      end if;
    end if;
    update public.packaging_versions
       set status = case p_action when 'approve' then 'approved' else 'changes_requested' end,
           decided_by = v_me, decided_at = now(), decision_note = nullif(trim(p_note), '')
     where id = p_version_id;
  elsif p_action = 'discard' then
    if v_v.status <> 'draft' then raise exception 'Only a draft can be discarded' using errcode = 'P0001'; end if;
    update public.packaging_versions set status = 'discarded' where id = p_version_id;
  else
    raise exception 'Unknown action' using errcode = 'P0001';
  end if;
  perform public.packaging_event(v_i.project_id, v_i.id, p_version_id, null, 'version_' || p_action, p_note);
end $$;
revoke all on function public.move_packaging_version(uuid, text, text) from public, anon;
grant execute on function public.move_packaging_version(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Files (uploaded to Cloudinary first; the path must be inside this business
-- and this piece: "<tenant>/<item>/…")
-- -----------------------------------------------------------------------------
create or replace function public.add_packaging_file(
  p_item_id uuid, p_version_id uuid, p_sample_id uuid, p_kind text, p_path text, p_file_name text,
  p_content_type text, p_size_bytes bigint
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_i public.packaging_items%rowtype; v_id uuid; v_st text; v_item uuid;
begin
  perform public.require_packaging_office();
  v_i := public.packaging_open_item(p_item_id);
  if (p_version_id is null) = (p_sample_id is null) then raise exception 'Attach the file to a version or a sample' using errcode = 'P0001'; end if;
  if p_kind not in ('artwork', 'dieline', 'mockup', 'photo', 'other') then raise exception 'Choose the file type' using errcode = 'P0001'; end if;
  if p_path is null or p_path not like public.current_tenant_id()::text || '/' || p_item_id::text || '/%'
     or p_path like '%..%' or p_path !~ '^[\w./-]+$' then
    raise exception 'Bad file' using errcode = 'P0001';
  end if;
  if p_version_id is not null then
    select status, item_id into v_st, v_item from public.packaging_versions where id = p_version_id;
    if v_item is distinct from p_item_id then raise exception 'Design version not found' using errcode = 'P0002'; end if;
    if v_st <> 'draft' then raise exception 'Files can only be added to a draft version' using errcode = 'P0001', hint = 'LOCKED'; end if;
  else
    select status, item_id into v_st, v_item from public.packaging_samples where id = p_sample_id;
    if v_item is distinct from p_item_id then raise exception 'Sample not found' using errcode = 'P0002'; end if;
    if v_st <> 'pending' then raise exception 'Photos can only be added while the sample is being checked' using errcode = 'P0001', hint = 'LOCKED'; end if;
  end if;
  insert into public.packaging_files (item_id, version_id, sample_id, kind, path, file_name, content_type, size_bytes)
  values (p_item_id, p_version_id, p_sample_id, p_kind, p_path, left(coalesce(nullif(trim(p_file_name), ''), 'file'), 200),
          left(p_content_type, 100), p_size_bytes)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.add_packaging_file(uuid, uuid, uuid, text, text, text, text, bigint) from public, anon;
grant execute on function public.add_packaging_file(uuid, uuid, uuid, text, text, text, text, bigint) to authenticated;

-- Returns the path, so the app can delete the file from Cloudinary.
create or replace function public.remove_packaging_file(p_file_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_f public.packaging_files%rowtype; v_st text;
begin
  perform public.require_packaging_office();
  select * into v_f from public.packaging_files where id = p_file_id for update;
  if not found then raise exception 'File not found' using errcode = 'P0002'; end if;
  perform public.packaging_open_item(v_f.item_id);
  if v_f.version_id is not null then
    select status into v_st from public.packaging_versions where id = v_f.version_id;
    if v_st <> 'draft' then raise exception 'Files of a version sent for review cannot be removed' using errcode = 'P0001', hint = 'LOCKED'; end if;
  else
    select status into v_st from public.packaging_samples where id = v_f.sample_id;
    if v_st <> 'pending' then raise exception 'Photos of a checked sample cannot be removed' using errcode = 'P0001', hint = 'LOCKED'; end if;
  end if;
  delete from public.packaging_files where id = p_file_id;
  return v_f.path;
end $$;
revoke all on function public.remove_packaging_file(uuid) from public, anon;
grant execute on function public.remove_packaging_file(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Printer quotes
-- -----------------------------------------------------------------------------
create or replace function public.save_packaging_quote(
  p_quote_id uuid, p_item_id uuid, p_supplier_id uuid, p_quote_date date, p_currency text, p_qty numeric,
  p_unit_price numeric, p_moq numeric, p_lead_days integer, p_valid_until date, p_notes text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_i public.packaging_items%rowtype; v_id uuid := p_quote_id; v_item uuid;
        v_date date := coalesce(p_quote_date, (now() at time zone 'Asia/Kolkata')::date);
begin
  perform public.require_packaging_office();
  if v_id is not null then
    select item_id into v_item from public.packaging_quotes where id = v_id for update;
    if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
    p_item_id := v_item;
  end if;
  v_i := public.packaging_open_item(p_item_id);
  if not exists (select 1 from public.suppliers where id = p_supplier_id and is_active) then
    raise exception 'Choose an active supplier' using errcode = 'P0001';
  end if;
  if p_currency not in ('INR', 'CNY', 'USD') then raise exception 'Choose the currency' using errcode = 'P0001'; end if;
  if v_date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The quote date cannot be in the future' using errcode = 'P0001'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'Enter the quantity quoted' using errcode = 'P0001'; end if;
  if coalesce(p_unit_price, -1) < 0 then raise exception 'Enter the price per piece' using errcode = 'P0001'; end if;
  if p_valid_until is not null and p_valid_until < v_date then raise exception 'Valid until is before the quote date' using errcode = 'P0001'; end if;

  if v_id is null then
    insert into public.packaging_quotes (item_id, supplier_id, quote_date, currency, qty, unit_price)
    values (p_item_id, p_supplier_id, v_date, p_currency, p_qty, p_unit_price) returning id into v_id;
    perform public.packaging_event(v_i.project_id, p_item_id, null, null, 'quote_added',
                                   (select name from public.suppliers where id = p_supplier_id));
  end if;
  update public.packaging_quotes
     set supplier_id = p_supplier_id, quote_date = v_date, currency = p_currency, qty = round(p_qty, 3),
         unit_price = round(p_unit_price, 4), moq = round(p_moq, 3), lead_days = p_lead_days,
         valid_until = p_valid_until, notes = nullif(trim(p_notes), '')
   where id = v_id;
  return v_id;
end $$;
revoke all on function public.save_packaging_quote(uuid, uuid, uuid, date, text, numeric, numeric, numeric, integer, date, text) from public, anon;
grant execute on function public.save_packaging_quote(uuid, uuid, uuid, date, text, numeric, numeric, numeric, integer, date, text) to authenticated;

-- choose (true) or unchoose (false) a quote; choosing one unchooses the others
create or replace function public.choose_packaging_quote(p_quote_id uuid, p_chosen boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_q public.packaging_quotes%rowtype; v_i public.packaging_items%rowtype;
begin
  perform public.require_packaging_office();
  select * into v_q from public.packaging_quotes where id = p_quote_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  v_i := public.packaging_open_item(v_q.item_id);
  if p_chosen then
    update public.packaging_quotes set is_chosen = false where item_id = v_q.item_id and is_chosen and id <> p_quote_id;
  end if;
  update public.packaging_quotes set is_chosen = p_chosen where id = p_quote_id;
  perform public.packaging_event(v_i.project_id, v_i.id, null, null, case when p_chosen then 'quote_chosen' else 'quote_unchosen' end,
                                 (select name from public.suppliers where id = v_q.supplier_id));
end $$;
revoke all on function public.choose_packaging_quote(uuid, boolean) from public, anon;
grant execute on function public.choose_packaging_quote(uuid, boolean) to authenticated;

create or replace function public.delete_packaging_quote(p_quote_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_q public.packaging_quotes%rowtype; v_i public.packaging_items%rowtype;
begin
  perform public.require_packaging_office();
  select * into v_q from public.packaging_quotes where id = p_quote_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  v_i := public.packaging_open_item(v_q.item_id);
  delete from public.packaging_quotes where id = p_quote_id;
  perform public.packaging_event(v_i.project_id, v_i.id, null, null, 'quote_removed',
                                 (select name from public.suppliers where id = v_q.supplier_id));
end $$;
revoke all on function public.delete_packaging_quote(uuid) from public, anon;
grant execute on function public.delete_packaging_quote(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Proofs and samples (of a version in review or approved)
-- -----------------------------------------------------------------------------
create or replace function public.save_packaging_sample(
  p_sample_id uuid, p_item_id uuid, p_version_id uuid, p_kind text, p_supplier_id uuid, p_received_on date, p_notes text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_i public.packaging_items%rowtype; v_id uuid := p_sample_id; v_s public.packaging_samples%rowtype; v_vst text; v_vitem uuid;
begin
  perform public.require_packaging_office();
  if v_id is not null then
    select * into v_s from public.packaging_samples where id = v_id for update;
    if not found then raise exception 'Sample not found' using errcode = 'P0002'; end if;
    if v_s.status <> 'pending' then raise exception 'This sample is already decided' using errcode = 'P0001'; end if;
    p_item_id := v_s.item_id;
    p_version_id := v_s.version_id;
  end if;
  v_i := public.packaging_open_item(p_item_id);
  if p_kind not in ('digital_proof', 'physical_sample') then raise exception 'Choose proof or sample' using errcode = 'P0001'; end if;
  select status, item_id into v_vst, v_vitem from public.packaging_versions where id = p_version_id;
  if v_vitem is distinct from p_item_id then raise exception 'Choose the design version' using errcode = 'P0001'; end if;
  if v_vst not in ('in_review', 'approved') then
    raise exception 'A sample is checked against a version in review or approved' using errcode = 'P0001';
  end if;
  if p_supplier_id is not null and not exists (select 1 from public.suppliers where id = p_supplier_id) then
    raise exception 'Supplier not found' using errcode = 'P0001';
  end if;
  if p_received_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date cannot be in the future' using errcode = 'P0001'; end if;

  if v_id is null then
    insert into public.packaging_samples (item_id, version_id, kind) values (p_item_id, p_version_id, p_kind) returning id into v_id;
    perform public.packaging_event(v_i.project_id, p_item_id, p_version_id, v_id, 'sample_added',
                                   case p_kind when 'digital_proof' then 'Digital proof' else 'Physical sample' end);
  end if;
  update public.packaging_samples
     set kind = p_kind, supplier_id = p_supplier_id, received_on = p_received_on, notes = nullif(trim(p_notes), '')
   where id = v_id;
  return v_id;
end $$;
revoke all on function public.save_packaging_sample(uuid, uuid, uuid, text, uuid, date, text) from public, anon;
grant execute on function public.save_packaging_sample(uuid, uuid, uuid, text, uuid, date, text) to authenticated;

create or replace function public.decide_packaging_sample(p_sample_id uuid, p_result text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_s public.packaging_samples%rowtype; v_i public.packaging_items%rowtype;
begin
  perform public.require_packaging_office();
  select * into v_s from public.packaging_samples where id = p_sample_id for update;
  if not found then raise exception 'Sample not found' using errcode = 'P0002'; end if;
  v_i := public.packaging_open_item(v_s.item_id);
  if p_result not in ('approved', 'rejected', 'pending') then raise exception 'Unknown result' using errcode = 'P0001'; end if;
  if p_result = 'pending' then
    if v_s.status = 'pending' then return; end if;
    if not public.has_role('super_admin') then
      raise exception 'Only a Super Admin can reopen a decided sample' using errcode = '42501';
    end if;
  elsif v_s.status <> 'pending' then
    raise exception 'This sample is already decided' using errcode = 'P0001';
  end if;
  if p_result = 'rejected' and length(trim(coalesce(p_note, ''))) = 0 then
    raise exception 'Say what is wrong with the sample' using errcode = 'P0001';
  end if;
  update public.packaging_samples
     set status = p_result,
         decided_by = case when p_result = 'pending' then null else auth.uid() end,
         decided_at = case when p_result = 'pending' then null else now() end,
         decision_note = case when p_result = 'pending' then null else nullif(trim(p_note), '') end
   where id = p_sample_id;
  perform public.packaging_event(v_i.project_id, v_i.id, v_s.version_id, p_sample_id, 'sample_' || p_result, p_note);
end $$;
revoke all on function public.decide_packaging_sample(uuid, text, text) from public, anon;
grant execute on function public.decide_packaging_sample(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Comments (on a project, a piece or a version)
-- -----------------------------------------------------------------------------
create or replace function public.packaging_comment(p_project_id uuid, p_item_id uuid, p_version_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare v_proj uuid := p_project_id;
begin
  perform public.require_packaging_office();
  if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Write the comment' using errcode = 'P0001'; end if;
  if p_item_id is not null then
    select project_id into v_proj from public.packaging_items where id = p_item_id;
    if v_proj is null then raise exception 'Packaging piece not found' using errcode = 'P0002'; end if;
  end if;
  if not exists (select 1 from public.packaging_projects where id = v_proj) then
    raise exception 'Packaging project not found' using errcode = 'P0002';
  end if;
  if p_version_id is not null and not exists (select 1 from public.packaging_versions where id = p_version_id and item_id = p_item_id) then
    raise exception 'Design version not found' using errcode = 'P0002';
  end if;
  perform public.packaging_event(v_proj, p_item_id, p_version_id, null, 'comment', p_note);
end $$;
revoke all on function public.packaging_comment(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.packaging_comment(uuid, uuid, uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. Purchase order lines carry the approved design of a packaging piece
-- -----------------------------------------------------------------------------
-- Runs inside save_supply_order (owner rights), so it reads the pieces as the
-- business's own definer; not an owner-rights function itself.
create or replace function public.supply_order_line_packaging()
returns trigger language plpgsql set search_path = public as $$
declare v_item uuid; v_name text; v_appr uuid; v_vitem uuid; v_vst text;
begin
  select i.id, i.name into v_item, v_name from public.packaging_items i where i.product_id = new.product_id and i.status = 'active';
  if new.packaging_version_id is not null then
    select item_id, status into v_vitem, v_vst from public.packaging_versions where id = new.packaging_version_id;
    if v_vitem is null or v_vitem is distinct from v_item then
      raise exception 'Line %: the design does not belong to this product', new.line_no using errcode = 'P0001';
    end if;
    if tg_op = 'INSERT' or new.packaging_version_id is distinct from old.packaging_version_id then
      if v_vst <> 'approved' then
        raise exception 'Line %: only the approved design of % can be ordered', new.line_no, v_name using errcode = 'P0001';
      end if;
    end if;
    return new;
  end if;
  if v_item is null then return new; end if;
  select id into v_appr from public.packaging_versions where item_id = v_item and status = 'approved';
  if v_appr is null then
    raise exception 'Line %: % has no approved design yet', new.line_no, v_name
      using errcode = 'P0001', hint = 'NO_APPROVED_DESIGN';
  end if;
  new.packaging_version_id := v_appr;
  return new;
end $$;
revoke all on function public.supply_order_line_packaging() from public, anon, authenticated;
create trigger supply_order_lines_packaging before insert or update of product_id, packaging_version_id
  on public.supply_order_lines for each row execute function public.supply_order_line_packaging();

-- -----------------------------------------------------------------------------
-- Owners: every owner-rights function sits inside the fence
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.require_packaging_office() owner to app_definer;
alter function public.packaging_event(uuid, uuid, uuid, uuid, text, text) owner to app_definer;
alter function public.packaging_open_item(uuid) owner to app_definer;
alter function public.save_packaging_project(uuid, uuid, text, text, date, text) owner to app_definer;
alter function public.set_packaging_project_status(uuid, text, text) owner to app_definer;
alter function public.save_packaging_item(uuid, uuid, text, text, numeric, uuid, jsonb) owner to app_definer;
alter function public.set_packaging_item_status(uuid, text, text) owner to app_definer;
alter function public.new_packaging_version(uuid, text) owner to app_definer;
alter function public.move_packaging_version(uuid, text, text) owner to app_definer;
alter function public.add_packaging_file(uuid, uuid, uuid, text, text, text, text, bigint) owner to app_definer;
alter function public.remove_packaging_file(uuid) owner to app_definer;
alter function public.save_packaging_quote(uuid, uuid, uuid, date, text, numeric, numeric, numeric, integer, date, text) owner to app_definer;
alter function public.choose_packaging_quote(uuid, boolean) owner to app_definer;
alter function public.delete_packaging_quote(uuid) owner to app_definer;
alter function public.save_packaging_sample(uuid, uuid, uuid, text, uuid, date, text) owner to app_definer;
alter function public.decide_packaging_sample(uuid, text, text) owner to app_definer;
alter function public.packaging_comment(uuid, uuid, uuid, text) owner to app_definer;
revoke create on schema public from app_definer;

-- -----------------------------------------------------------------------------
-- Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0059 check failed: owner-rights function outside the fence';
  end if;
  if exists (select 1 from public.supply_order_lines where packaging_version_id is not null) then
    raise exception '0059 check failed: existing order lines must carry no design';
  end if;
end $$;
