-- Rollback 0075 (packaging for Super Admins only) -> 0074.
drop view public.supply_order_kind;
drop trigger supply_order_line_packaging_admin on public.supply_order_lines;
drop function public.supply_order_line_packaging_admin();
drop trigger packing_super_admin on public.packing_jobs;
drop function public.packing_super_admin();

do $$
declare t text;
begin
  foreach t in array array['packaging_projects', 'packaging_items', 'packaging_versions', 'packaging_samples',
                           'packaging_files', 'packaging_quotes', 'packaging_events', 'packing_jobs', 'packing_job_lines'] loop
    execute format('drop policy %I on public.%I', t || '_select', t);
    if t = 'packaging_quotes' then
      execute format('create policy %I on public.%I for select to authenticated
                        using (tenant_id = (select public.current_tenant_id())
                               and (select public.has_role(''super_admin'', ''manager'')))', t || '_select', t);
    else
      execute format('create policy %I on public.%I for select to authenticated
                        using (tenant_id = (select public.current_tenant_id())
                               and (select public.has_role(''super_admin'', ''manager'', ''warehouse'')))', t || '_select', t);
    end if;
  end loop;
end $$;

create or replace function public.require_packaging_office()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can work on packaging' using errcode = '42501';
  end if;
end $$;
