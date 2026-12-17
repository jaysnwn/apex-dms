-- =============================================================================
-- 0066  Supplier quotations and comparison (Jay's supply chain brief)
--
-- A request for quotation (RFQ) names one product (a part, a packaging piece
-- or a finished product) and the quantity wanted. Each supplier's answer is a
-- quote on it: currency, price per piece, MOQ, lead time, validity, terms.
-- The RFQ page compares them side by side in rupees at the latest exchange
-- rate; the office awards one, and "Order from this quote" opens a purchase
-- order with the supplier, currency, quantity and price filled in.
--
-- Office only (Super Admin, Manager), like every price in the supply chain.
-- Needs the supply chain switched on.
-- =============================================================================

create table public.rfqs (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id),
  rfq_no           text not null,
  product_id       uuid not null,
  qty              numeric(12,3) not null check (qty > 0),
  needed_by        date,
  notes            text check (notes is null or length(notes) <= 2000),
  status           text not null default 'open' check (status in ('open', 'awarded', 'cancelled')),
  awarded_quote_id uuid,
  cancel_reason    text,
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, rfq_no),
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  check ((status = 'awarded') = (awarded_quote_id is not null)),
  check ((status = 'cancelled') = (cancel_reason is not null))
);
create index rfqs_product_idx on public.rfqs (product_id);
create index rfqs_open_idx on public.rfqs (status, created_at desc);

create table public.rfq_quotes (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id),
  rfq_id       uuid not null,
  supplier_id  uuid not null,
  quote_date   date not null,
  currency     char(3) not null default 'INR' check (currency in ('INR', 'CNY', 'USD')),
  unit_price   numeric(14,4) not null check (unit_price >= 0),
  moq          numeric(12,3) check (moq is null or moq > 0),
  lead_days    integer check (lead_days is null or lead_days between 0 and 365),
  valid_until  date,
  terms        text check (terms is null or length(terms) <= 300),
  notes        text check (notes is null or length(notes) <= 1000),
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, id),
  unique (rfq_id, supplier_id),
  foreign key (tenant_id, rfq_id) references public.rfqs (tenant_id, id),
  foreign key (tenant_id, supplier_id) references public.suppliers (tenant_id, id),
  check (valid_until is null or valid_until >= quote_date)
);
alter table public.rfqs add constraint rfqs_awarded_quote_fkey
  foreign key (tenant_id, awarded_quote_id) references public.rfq_quotes (tenant_id, id);
comment on table public.rfqs is 'Requests for quotation: one product, the quantity wanted; suppliers answer with rfq_quotes.';
comment on column public.rfq_quotes.terms is 'Payment and delivery terms as the supplier wrote them (e.g. 30% advance, FOB Shenzhen).';

do $$
declare t text;
begin
  foreach t in array array['rfqs', 'rfq_quotes'] loop
    execute format('create trigger aa_tenant_stamp before insert or update of tenant_id on public.%I
                      for each row execute function public.tenant_stamp()', t);
    execute format('create trigger %I after insert or delete or update on public.%I
                      for each row execute function public.audit_row()', t || '_audit', t);
    execute format('create trigger %I before update on public.%I
                      for each row execute function public.set_updated_at()', t || '_updated_at', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy definer_tenant_fence on public.%I for all to app_definer
                      using (tenant_id = (select public.current_tenant_id()))
                      with check (tenant_id = (select public.current_tenant_id()))', t);
    execute format('create policy %I on public.%I for select to authenticated
                      using (tenant_id = (select public.current_tenant_id())
                             and (select public.has_role(''super_admin'', ''manager'')))', t || '_select', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to app_definer', t);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Functions
-- -----------------------------------------------------------------------------
create or replace function public.rfq_open(p_rfq_id uuid)
returns public.rfqs language plpgsql security definer set search_path = public as $$
declare v public.rfqs%rowtype;
begin
  select * into v from public.rfqs where id = p_rfq_id for update;
  if not found then raise exception 'Request for quotation not found' using errcode = 'P0002'; end if;
  if v.status = 'cancelled' then raise exception '% is cancelled', v.rfq_no using errcode = 'P0001'; end if;
  return v;
end $$;
revoke all on function public.rfq_open(uuid) from public, anon, authenticated;

create or replace function public.save_rfq(p_rfq_id uuid, p_product_id uuid, p_qty numeric, p_needed_by date, p_notes text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v public.rfqs%rowtype; v_id uuid := p_rfq_id;
begin
  perform public.require_supply_desk();
  if not exists (select 1 from public.products where id = p_product_id and is_active) then
    raise exception 'Choose the product' using errcode = 'P0001';
  end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'Enter the quantity wanted' using errcode = 'P0001'; end if;
  if v_id is null then
    insert into public.rfqs (rfq_no, product_id, qty, needed_by, notes)
    values (public.next_document_number('RFQ', (now() at time zone 'Asia/Kolkata')::date), p_product_id, round(p_qty, 3),
            p_needed_by, nullif(trim(p_notes), ''))
    returning id into v_id;
  else
    v := public.rfq_open(v_id);
    if v.product_id <> p_product_id and exists (select 1 from public.rfq_quotes where rfq_id = v_id) then
      raise exception 'Suppliers have quoted for this product; start a new request for another one' using errcode = 'P0001';
    end if;
    update public.rfqs set product_id = p_product_id, qty = round(p_qty, 3), needed_by = p_needed_by, notes = nullif(trim(p_notes), '')
     where id = v_id;
  end if;
  return v_id;
end $$;
revoke all on function public.save_rfq(uuid, uuid, numeric, date, text) from public, anon;
grant execute on function public.save_rfq(uuid, uuid, numeric, date, text) to authenticated;

create or replace function public.save_rfq_quote(
  p_quote_id uuid, p_rfq_id uuid, p_supplier_id uuid, p_quote_date date, p_currency text, p_unit_price numeric,
  p_moq numeric, p_lead_days integer, p_valid_until date, p_terms text, p_notes text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_quote_id; v_rfq uuid; v public.rfqs%rowtype;
        v_date date := coalesce(p_quote_date, (now() at time zone 'Asia/Kolkata')::date);
begin
  perform public.require_supply_desk();
  if v_id is not null then
    select rfq_id into v_rfq from public.rfq_quotes where id = v_id for update;
    if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
    p_rfq_id := v_rfq;
  end if;
  v := public.rfq_open(p_rfq_id);
  if not exists (select 1 from public.suppliers where id = p_supplier_id and is_active) then
    raise exception 'Choose an active supplier' using errcode = 'P0001';
  end if;
  if p_currency not in ('INR', 'CNY', 'USD') then raise exception 'Choose the currency' using errcode = 'P0001'; end if;
  if v_date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The quote date cannot be in the future' using errcode = 'P0001'; end if;
  if coalesce(p_unit_price, -1) < 0 then raise exception 'Enter the price per piece' using errcode = 'P0001'; end if;
  if p_moq is not null and p_moq <= 0 then raise exception 'MOQ must be more than zero' using errcode = 'P0001'; end if;
  if p_lead_days is not null and (p_lead_days < 0 or p_lead_days > 365) then raise exception 'Lead time must be 0–365 days' using errcode = 'P0001'; end if;
  if p_valid_until is not null and p_valid_until < v_date then raise exception 'Valid until is before the quote date' using errcode = 'P0001'; end if;
  if exists (select 1 from public.rfq_quotes where rfq_id = p_rfq_id and supplier_id = p_supplier_id and id is distinct from v_id) then
    raise exception 'This supplier has already quoted: edit that quote' using errcode = 'P0001';
  end if;
  if v_id is null then
    insert into public.rfq_quotes (rfq_id, supplier_id, quote_date, currency, unit_price)
    values (p_rfq_id, p_supplier_id, v_date, p_currency, round(p_unit_price, 4)) returning id into v_id;
  end if;
  update public.rfq_quotes
     set supplier_id = p_supplier_id, quote_date = v_date, currency = p_currency, unit_price = round(p_unit_price, 4),
         moq = round(p_moq, 3), lead_days = p_lead_days, valid_until = p_valid_until,
         terms = nullif(trim(p_terms), ''), notes = nullif(trim(p_notes), '')
   where id = v_id;
  return v_id;
end $$;
revoke all on function public.save_rfq_quote(uuid, uuid, uuid, date, text, numeric, numeric, integer, date, text, text) from public, anon;
grant execute on function public.save_rfq_quote(uuid, uuid, uuid, date, text, numeric, numeric, integer, date, text, text) to authenticated;

create or replace function public.delete_rfq_quote(p_quote_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_q public.rfq_quotes%rowtype; v public.rfqs%rowtype;
begin
  perform public.require_supply_desk();
  select * into v_q from public.rfq_quotes where id = p_quote_id for update;
  if not found then raise exception 'Quote not found' using errcode = 'P0002'; end if;
  v := public.rfq_open(v_q.rfq_id);
  if v.awarded_quote_id = p_quote_id then
    raise exception 'This quote is awarded; reopen the request first' using errcode = 'P0001';
  end if;
  delete from public.rfq_quotes where id = p_quote_id;
end $$;
revoke all on function public.delete_rfq_quote(uuid) from public, anon;
grant execute on function public.delete_rfq_quote(uuid) to authenticated;

-- Award a quote (p_quote_id), or reopen the request (null).
create or replace function public.award_rfq(p_rfq_id uuid, p_quote_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v public.rfqs%rowtype;
begin
  perform public.require_supply_desk();
  v := public.rfq_open(p_rfq_id);
  if p_quote_id is not null then
    if not exists (select 1 from public.rfq_quotes where id = p_quote_id and rfq_id = p_rfq_id) then
      raise exception 'Quote not found' using errcode = 'P0002';
    end if;
    if exists (select 1 from public.rfq_quotes where id = p_quote_id and valid_until < (now() at time zone 'Asia/Kolkata')::date) then
      raise exception 'This quote has expired; ask the supplier to confirm it and update the date' using errcode = 'P0001';
    end if;
    update public.rfqs set status = 'awarded', awarded_quote_id = p_quote_id where id = p_rfq_id;
  else
    update public.rfqs set status = 'open', awarded_quote_id = null where id = p_rfq_id;
  end if;
end $$;
revoke all on function public.award_rfq(uuid, uuid) from public, anon;
grant execute on function public.award_rfq(uuid, uuid) to authenticated;

create or replace function public.cancel_rfq(p_rfq_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v public.rfqs%rowtype;
begin
  perform public.require_supply_desk();
  v := public.rfq_open(p_rfq_id);
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter why it is cancelled' using errcode = 'P0001'; end if;
  update public.rfqs set status = 'cancelled', awarded_quote_id = null, cancel_reason = trim(p_reason) where id = p_rfq_id;
end $$;
revoke all on function public.cancel_rfq(uuid, text) from public, anon;
grant execute on function public.cancel_rfq(uuid, text) to authenticated;

grant create on schema public to app_definer;
alter function public.rfq_open(uuid) owner to app_definer;
alter function public.save_rfq(uuid, uuid, numeric, date, text) owner to app_definer;
alter function public.save_rfq_quote(uuid, uuid, uuid, date, text, numeric, numeric, integer, date, text, text) owner to app_definer;
alter function public.delete_rfq_quote(uuid) owner to app_definer;
alter function public.award_rfq(uuid, uuid) owner to app_definer;
alter function public.cancel_rfq(uuid, text) owner to app_definer;
revoke create on schema public from app_definer;
