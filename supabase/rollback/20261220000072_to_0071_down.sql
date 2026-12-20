-- Rollback 0072 (notifications for the office) -> 0071.
-- Removes the office notifications, the per-person "switched off" lists and the
-- big-order amount, and puts notify(), notify_me_test() and
-- scheduled_notifications() back as 0049 wrote them. Notifications already sent
-- stay in everyone's list (they are ordinary rows of the 0049 table).
-- The scheduled jobs are removed; the pg_cron and pg_net extensions stay
-- installed (harmless, and other Supabase features may use pg_net).

-- the clock
do $$
declare j text;
begin
  if to_regnamespace('cron') is not null then
    for j in select jobname from cron.job where jobname like 'dms-notify-%' loop
      perform cron.unschedule(j);
    end loop;
  end if;
end $$;

drop trigger zz_push_ping on public.notifications;
drop trigger zz_staff_on_note on public.notifications;
drop trigger zz_staff_on_order on public.orders;
drop trigger zz_staff_on_invoice on public.invoices;
drop trigger zz_staff_on_invoice_change on public.invoices;
drop trigger zz_staff_on_invoice_delete on public.invoices;
drop trigger zz_staff_on_write_off on public.invoice_write_offs;
drop trigger zz_staff_on_payment on public.payments;
drop trigger zz_staff_on_payment_change on public.payments;
drop trigger zz_staff_on_expense on public.expenses;
drop trigger zz_staff_on_visit_event on public.visit_events;
drop trigger zz_staff_on_retailer on public.retailers;
drop trigger zz_staff_on_credit_note on public.credit_notes;
drop trigger zz_staff_on_replacement on public.replacements;

drop function public.run_notification_slot(text);
drop function public.push_ping();
drop function public.staff_on_note();
drop function public.notify_incentive_slab(uuid, uuid);
drop function public.staff_on_replacement();
drop function public.staff_on_credit_note();
drop function public.staff_on_retailer();
drop function public.staff_on_visit_event();
drop function public.staff_on_expense();
drop function public.staff_on_payment_change();
drop function public.staff_on_payment();
drop function public.staff_on_write_off();
drop function public.staff_on_invoice_delete();
drop function public.staff_on_invoice_change();
drop function public.staff_on_invoice();
drop function public.staff_on_order();
drop function public.set_big_order_amount(numeric);
drop function public.set_notification_muted(text, boolean);
drop function public.my_notification_settings();
drop function public.notif_works_on(uuid, uuid, date);
drop function public.notif_today();
drop function public.notif_name(uuid);
drop function public.notif_actor_role(uuid);
drop function public.notify_staff(uuid, text[], text, text, text, text, text, text, uuid);

drop table public.notification_settings;
alter table public.company_settings drop column big_order_amount;
drop table app_private.settings;
drop schema app_private;
do $$ begin
  if to_regnamespace('net') is not null then
    execute 'revoke execute on all functions in schema net from app_definer';
    execute 'revoke usage on schema net from app_definer';
  end if;
end $$;

-- 0049's versions, word for word
create or replace function public.notify(p_tenant uuid, p_user uuid, p_kind text, p_title text, p_body text,
                                         p_url text, p_tone text default 'info', p_dedupe text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_tenant is null then return; end if;
  if not exists (select 1 from public.tenant_members where tenant_id = p_tenant and user_id = p_user and is_active) then return; end if;
  insert into public.notifications (tenant_id, user_id, kind, title, body, url, tone, dedupe_key)
  values (p_tenant, p_user, p_kind, left(p_title, 120), left(p_body, 300), p_url, coalesce(p_tone, 'info'), p_dedupe)
  on conflict do nothing;
end $$;

create or replace function public.notify_me_test()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_active_user() then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  perform public.notify(public.current_tenant_id(), auth.uid(), 'test', 'Notifications are on 🔔',
    'This is how you will hear about targets, approvals and orders.', '/m/notifications', 'success',
    'test:' || to_char(now(), 'YYYYMMDDHH24MI'));
end $$;

create or replace function public.scheduled_notifications(p_tenant uuid, p_kind text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
  v_n   integer := 0;
  s     record;
  v     jsonb; d jsonb;
  v_ds numeric; v_dc numeric; v_s numeric; v_c numeric; v_vp integer; v_vd integer;
  v_parts text[];
begin
  if p_kind not in ('morning', 'evening') then raise exception 'Unknown kind' using errcode = '22023'; end if;
  if auth.uid() is not null then raise exception 'Server only' using errcode = '42501'; end if;
  perform set_config('app.tenant_id', p_tenant::text, true);
  if extract(isodow from v_day) = 7 then return 0; end if;   -- Sunday off
  if p_kind = 'morning' then
    -- make today's visit lists first, as opening the route would
    begin
      perform public.generate_route_visits(v_day, null);
    exception when others then null;   -- planning is best effort here
    end;
  end if;
  for s in select m.user_id from public.tenant_members m where m.tenant_id = p_tenant and m.role = 'salesman' and m.is_active loop
    v := public.salesman_progress(s.user_id, v_day);
    d := v -> 'daily';
    v_ds := (d ->> 'sales_target')::numeric; v_dc := (d ->> 'collection_target')::numeric;
    v_s := (d ->> 'sales')::numeric; v_c := (d ->> 'collection')::numeric;
    v_vp := (d ->> 'visits_planned')::integer; v_vd := (d ->> 'visits_done')::integer;
    v_parts := array[]::text[];
    if p_kind = 'morning' then
      if v_vp > 0 then v_parts := v_parts || format('%s shop%s on your route', v_vp, case when v_vp = 1 then '' else 's' end); end if;
      if v_ds > 0 then v_parts := v_parts || format('sell %s', public.inr_text(v_ds)); end if;
      if v_dc > 0 then v_parts := v_parts || format('collect %s', public.inr_text(v_dc)); end if;
      continue when cardinality(v_parts) = 0;
      perform public.notify(p_tenant, s.user_id, 'morning_plan', 'Good morning! Today''s plan ☀️',
        'Today: ' || array_to_string(v_parts, ' · '), '/m', 'info', 'morning:' || v_day);
    else
      if v_ds > 0 and v_s < v_ds then v_parts := v_parts || format('%s more sales', public.inr_text(v_ds - v_s)); end if;
      if v_dc > 0 and v_c < v_dc then v_parts := v_parts || format('%s more collection', public.inr_text(v_dc - v_c)); end if;
      if v_vp > v_vd + (d ->> 'visits_missed')::integer then
        v_parts := v_parts || format('%s shop%s to visit', v_vp - v_vd - (d ->> 'visits_missed')::integer,
                                     case when v_vp - v_vd - (d ->> 'visits_missed')::integer = 1 then '' else 's' end);
      end if;
      continue when cardinality(v_parts) = 0;
      perform public.notify(p_tenant, s.user_id, 'evening_push', 'You can still hit today''s target 💪',
        array_to_string(v_parts, ' · ') || '. One more shop can do it!', '/m', 'warning', 'evening:' || v_day);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function public.scheduled_notifications(uuid, text) from public, anon, authenticated, postgres;
grant execute on function public.scheduled_notifications(uuid, text) to service_role;
