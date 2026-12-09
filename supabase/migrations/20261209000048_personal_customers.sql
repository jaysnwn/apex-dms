-- Personal customers (0048)
--
-- Customers split into shops (retailers) and personal customers: people billed
-- in their own name, like friends or family, not a mobile shop. The Retailers
-- page shows them on separate tabs and the salesman's routes leave them out.
--
--   1. retailers.is_personal, false for every customer (a shop). Which existing
--      customers are personal is set once afterwards by
--      scripts/deploy/oneoff/20261209_personal_customers.sql (a migration
--      changes no existing rows), then by staff on each customer's page.
--   2. generate_route_visits() plans no visits to personal customers.

alter table public.retailers add column is_personal boolean not null default false;
comment on column public.retailers.is_personal is
  'A person billed in their own name (friend, family), not a shop: own tab on Retailers, never on a salesman''s route.';

CREATE OR REPLACE FUNCTION public.generate_route_visits(p_date date, p_route uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_today date := public.ist_today();
  v_office boolean := public.has_role('super_admin', 'manager', 'billing');
  v_n integer := 0; v_add integer;
  rt record; v_plan uuid; v_sm uuid;
begin
  if not public.is_active_user() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_date < v_today - 1 or p_date > v_today + 31 then
    raise exception 'Visits are planned from today up to 31 days ahead' using errcode = 'P0001';
  end if;
  perform public.sync_route_salesmen();

  -- yesterday's untouched visits become "missed (not visited)"
  if p_date >= v_today then
    with m as (
      update public.visits set status = 'missed', missed_reason = 'Not visited'
       where planned_date < v_today and planned_date >= v_today - 31 and status in ('planned', 'in_progress') and checkin_at is null
         and (v_office or salesman_id = auth.uid())
      returning id)
    insert into public.visit_events (visit_id, action, happened_at, performed_by, result)
    select id, 'auto_missed', now(), null, '{"reason":"Not visited"}' from m;
  end if;

  for rt in
    select r.id, r.visit_days, r.visit_frequency, r.fortnight_anchor, a.salesman_id
      from public.routes r
      join public.route_assignments a on a.route_id = r.id and a.status = 'active'
                                     and a.start_date <= p_date and (a.end_date is null or a.end_date >= p_date)
     where r.is_active and r.archived_at is null
       and (p_route is null or r.id = p_route)
       and (v_office or a.salesman_id = auth.uid())
       and extract(isodow from p_date)::smallint = any (r.visit_days)
       and r.visit_frequency <> 'on_demand'
  loop
    -- a skipped day (cancelled plan) or a manual plan for this day is respected
    if exists (select 1 from public.route_plans where route_id = rt.id and plan_date = p_date and status = 'cancelled') then continue; end if;
    select id, salesman_id into v_plan, v_sm from public.route_plans where route_id = rt.id and plan_date = p_date and status = 'planned';
    if v_plan is null then
      if not exists (select 1 from public.route_outlets ro where ro.route_id = rt.id and ro.is_active
                      and public.outlet_due(rt.visit_days, rt.visit_frequency, rt.fortnight_anchor, ro.visit_frequency, ro.visit_days, p_date)) then
        continue;
      end if;
      insert into public.route_plans (route_id, salesman_id, plan_date, source, created_by)
      values (rt.id, rt.salesman_id, p_date, 'schedule', null)
      on conflict do nothing
      returning id, salesman_id into v_plan, v_sm;
      if v_plan is null then
        select id, salesman_id into v_plan, v_sm from public.route_plans where route_id = rt.id and plan_date = p_date and status = 'planned';
      end if;
    end if;
    with ins as (
      insert into public.visits (route_plan_id, route_id, retailer_id, salesman_id, planned_date, planned_sequence, source)
      select v_plan, rt.id, ro.retailer_id, v_sm, p_date, r.route_sequence, 'schedule'
        from public.route_outlets ro join public.retailers r on r.id = ro.retailer_id
       where ro.route_id = rt.id and ro.is_active and r.status in ('active', 'on_hold') and not r.is_personal
         and public.outlet_due(rt.visit_days, rt.visit_frequency, rt.fortnight_anchor, ro.visit_frequency, ro.visit_days, p_date)
         and not exists (select 1 from public.visits v where v.retailer_id = ro.retailer_id and v.planned_date = p_date
                          and v.status not in ('rescheduled', 'cancelled'))
      on conflict do nothing
      returning 1)
    select count(*) into v_add from ins;
    v_n := v_n + v_add;
  end loop;
  return v_n;
end $function$;

do $$
begin
  if pg_get_userbyid((select proowner from pg_proc where oid = 'public.generate_route_visits(date,uuid)'::regprocedure)) <> 'app_definer' then
    raise exception '0048 check failed: generate_route_visits must stay inside the tenant fence';
  end if;
  if exists (select 1 from public.retailers where is_personal) then
    raise exception '0048 check failed: every customer starts as a shop';
  end if;
end $$;
