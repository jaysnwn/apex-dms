-- =============================================================================
-- 0075  Packaging: its own section, Super Admins only
--
-- Jay, 21 Dec 2026: packaging moves out of Supply into its own section with
-- packing and printer orders, and only Super Admins use it.
--   - Packaging projects, pieces, designs, files, printer quotes, samples and
--     history: seen and changed by a Super Admin only (was Super Admin and
--     Manager; the warehouse could see designs).
--   - Packing jobs: recorded, undone and seen by a Super Admin only (was also
--     Manager and warehouse).
--   - Printer orders (purchase orders whose every line is a packaging piece):
--     only a Super Admin can put a packaging piece on a purchase order, and
--     records the printer's delivery on it. The quality check of that delivery
--     stays in Supply → Receiving & QC, as for every delivery.
--   - supply_order_kind tells the screens which orders are printer orders, so
--     Supply lists import orders and Packaging lists printer orders.
-- =============================================================================

-- 1. Who may work on packaging
create or replace function public.require_packaging_office()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin') then
    raise exception 'Only a Super Admin can work on packaging' using errcode = '42501';
  end if;
end $$;
revoke all on function public.require_packaging_office() from public, anon, authenticated;

-- 2. Who may see it
do $$
declare t text;
begin
  foreach t in array array['packaging_projects', 'packaging_items', 'packaging_versions', 'packaging_samples',
                           'packaging_files', 'packaging_quotes', 'packaging_events', 'packing_jobs', 'packing_job_lines'] loop
    execute format('drop policy %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated
                      using (tenant_id = (select public.current_tenant_id())
                             and (select public.has_role(''super_admin'')))', t || '_select', t);
  end loop;
end $$;

-- 3. Packing: recorded and undone by a Super Admin only. record_packing and
--    cancel_packing still check the supply chain floor; this adds the rest.
create or replace function public.packing_super_admin()
returns trigger language plpgsql set search_path = public as $$
begin
  if not public.has_role('super_admin') then
    raise exception 'Only a Super Admin can record or undo packing' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.packing_super_admin() from public, anon, authenticated;
create trigger packing_super_admin before insert or update on public.packing_jobs
  for each row execute function public.packing_super_admin();

-- 4. Printer orders: a packaging piece goes on a purchase order only by a Super Admin.
create or replace function public.supply_order_line_packaging_admin()
returns trigger language plpgsql set search_path = public as $$
begin
  if exists (select 1 from public.products where id = new.product_id and item_type = 'packaging')
     and not public.has_role('super_admin') then
    raise exception 'Only a Super Admin can order packaging' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.supply_order_line_packaging_admin() from public, anon, authenticated;
create trigger supply_order_line_packaging_admin before insert or update of product_id on public.supply_order_lines
  for each row execute function public.supply_order_line_packaging_admin();

-- 5. Which orders are printer orders (every line a packaging piece).
create view public.supply_order_kind with (security_invoker = true) as
select l.order_id, bool_and(p.item_type is not distinct from 'packaging') as packaging
  from public.supply_order_lines l
  join public.products p on p.id = l.product_id
 group by l.order_id;
comment on view public.supply_order_kind is 'packaging = true: a printer order (every line a packaging piece), listed under Packaging → Orders instead of Supply.';
revoke all on public.supply_order_kind from public, anon, authenticated;
grant select on public.supply_order_kind to authenticated;

grant create on schema public to app_definer;
alter function public.require_packaging_office() owner to app_definer;
revoke create on schema public from app_definer;
