-- Rollback 0073 (office check-in, view-only managers) -> 0072.
-- Removes office places, the day records (check-in times, locations, selfie
-- paths), the view-only switch and its guards, the employee photo, the late-after
-- time and the 8:30 pm job. Selfie files already on Cloudinary are not deleted
-- here. The 'duty' positions stay in salesman_locations (ordinary rows).

do $$
begin
  if to_regnamespace('cron') is not null then
    if exists (select 1 from cron.job where jobname = 'dms-notify-office-reminder') then
      perform cron.unschedule('dms-notify-office-reminder');
    end if;
  end if;
end $$;

do $$
declare r record;
begin
  for r in select g.tgname, c.relname from pg_trigger g join pg_class c on c.oid = g.tgrelid
            where c.relnamespace = 'public'::regnamespace and g.tgname in ('zz_view_only', 'zz_view_only_own') loop
    execute format('drop trigger %I on public.%I', r.tgname, r.relname);
  end loop;
end $$;

drop function public.view_only_exempt_tables();
drop function public.view_only_own_guard();
drop function public.view_only_guard();
drop function public.is_view_only();
drop function public.scheduled_office_notifications(uuid, text);
drop function public.office_selfies_removed(uuid[]);
drop function public.office_old_selfies(integer);
drop function public.set_member_view_only(uuid, boolean);
drop function public.set_employee_photo(uuid, text);
drop function public.set_late_after(time);
drop function public.set_attendance_place(uuid, text, numeric, numeric, integer, boolean);
drop function public.office_reopen(uuid, text);
drop function public.office_admin_check_out(uuid, timestamptz, text);
drop function public.office_admin_start(uuid, text);
drop function public.office_decide_field(uuid, boolean, text);
drop function public.office_ping(numeric, numeric, numeric);
drop function public.office_notify_out(uuid);
drop function public.office_check_out(numeric, numeric, numeric, text, text);
drop function public.office_check_in(numeric, numeric, numeric, text, text, text);
drop function public.office_field_open(timestamptz);
drop function public.office_day_state();
drop function public.office_day_km(uuid);
drop function public.office_nearest(uuid, numeric, numeric);
drop function public.office_required(uuid, uuid, date);
drop function public.office_admin_ok();

drop table public.office_days;
drop table public.attendance_places;
alter table public.hr_employees drop column photo_path;
alter table public.tenant_members drop column view_only;
alter table public.company_settings drop column late_after;

-- 0072's run_notification_slot, word for word
create or replace function public.run_notification_slot(p_slot text)
returns integer language plpgsql set search_path = public as $$
declare t record; v_n integer := 0; v_kinds text[];
begin
  if auth.uid() is not null then raise exception 'Server only' using errcode = '42501'; end if;
  v_kinds := case p_slot when 'evening_close' then array['incentive', 'summary'] else array[p_slot] end;
  for t in select id from public.tenants where status in ('trial', 'active') loop
    for i in 1 .. cardinality(v_kinds) loop
      begin
        v_n := v_n + public.scheduled_notifications(t.id, v_kinds[i]);
      exception when others then
        raise warning 'notifications % for %: %', v_kinds[i], t.id, sqlerrm;
      end;
    end loop;
  end loop;
  return v_n;
end $$;
