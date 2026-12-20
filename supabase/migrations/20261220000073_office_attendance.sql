-- =============================================================================
-- Office check-in with a selfie; the salesman's day; view-only managers (0073)
--
-- Asked by Jay 20 Dec 2026. Salesmen and Managers check in at the office in the
-- morning (live selfie, GPS, time) and check out in the evening.
--   * Check-in only inside an office place's radius (Super Admin sets the
--     places: name, location, radius). Check-out anywhere; outside the office a
--     reason is required and the day is flagged.
--   * After the business's "late after" time (default 11:00) the check-in is Late.
--   * A salesman who starts in the field asks "Start from field" (selfie, GPS,
--     reason); an admin approves or refuses. An admin can also start his day,
--     check him out (forgot) or reopen a checked-out day.
--   * The salesman app is locked before check-in and after check-out (the app
--     asks office_field_open); expenses and leave stay open. Only on working days
--     and only once the business has an office place.
--   * Kilometres: the day's points (office in, shop check-ins/outs, positions sent
--     every few minutes while checked in, office out) added up.
--   * Notifications to Super Admin + Manager: every check-in (Late), check-out
--     with the day's summary, start-from-field requests; to the person: 8:30 pm
--     "still checked in", the field decision; admins' 9:15 list "not checked out
--     yesterday".
--   * Selfies are kept one week (the app deletes them from Cloudinary and clears
--     the path); a selfie chosen as the employee's photo is kept.
--   * View only: the Super Admin switches a Manager to view only. A guard on
--     every business table refuses any change by that login, except his own
--     check-in, notifications, device, his own leave and his own expenses.
--
-- Rollback: supabase/rollback/20261220000073_to_0072_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tables and columns
-- -----------------------------------------------------------------------------
create table public.attendance_places (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id),
  name        text not null check (length(trim(name)) between 1 and 60),
  latitude    numeric(9,6) not null check (latitude between -90 and 90),
  longitude   numeric(9,6) not null check (longitude between -180 and 180),
  radius_m    integer not null default 150 check (radius_m between 30 and 2000),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid(),
  unique (tenant_id, id)
);
comment on table public.attendance_places is 'Where Salesmen and Managers may check in (0073).';

create table public.office_days (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants (id),
  user_id             uuid not null,
  day                 date not null,
  status              text not null check (status in ('pending', 'in', 'out', 'refused')),
  start_mode          text not null default 'office' check (start_mode in ('office', 'field', 'admin')),
  checkin_at          timestamptz,
  checkin_latitude    numeric(9,6),
  checkin_longitude   numeric(9,6),
  checkin_accuracy_m  numeric(8,1),
  checkin_place_id    uuid,
  checkin_distance_m  integer,
  checkin_selfie      text check (checkin_selfie is null or length(checkin_selfie) <= 300),
  late                boolean not null default false,
  field_reason        text check (field_reason is null or length(field_reason) <= 300),
  decided_by          uuid,
  decided_at          timestamptz,
  decision_note       text check (decision_note is null or length(decision_note) <= 300),
  checkout_at         timestamptz,
  checkout_latitude   numeric(9,6),
  checkout_longitude  numeric(9,6),
  checkout_accuracy_m numeric(8,1),
  checkout_place_id   uuid,
  checkout_distance_m integer,
  checkout_selfie     text check (checkout_selfie is null or length(checkout_selfie) <= 300),
  checkout_outside    boolean not null default false,
  checkout_reason     text check (checkout_reason is null or length(checkout_reason) <= 300),
  checkout_by         uuid,
  reopened_by         uuid,
  reopened_at         timestamptz,
  reopen_reason       text check (reopen_reason is null or length(reopen_reason) <= 300),
  km                  numeric(8,1),
  selfies_removed_at  timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (tenant_id, user_id, day),
  foreign key (tenant_id, user_id) references public.tenant_members (tenant_id, user_id) on delete cascade,
  foreign key (tenant_id, checkin_place_id) references public.attendance_places (tenant_id, id),
  foreign key (tenant_id, checkout_place_id) references public.attendance_places (tenant_id, id),
  check (checkout_at is null or checkin_at is null or checkout_at >= checkin_at)
);
comment on table public.office_days is 'A Salesman''s or Manager''s day: office check-in and check-out with selfie and GPS (0073).';
create index office_days_day on public.office_days (tenant_id, day);

alter table public.company_settings add column late_after time not null default '11:00';
comment on column public.company_settings.late_after is 'Office check-ins after this time (India) are Late (0073).';
alter table public.tenant_members add column view_only boolean not null default false;
comment on column public.tenant_members.view_only is 'A Manager who can see everything and change nothing (0073).';
alter table public.hr_employees add column photo_path text check (photo_path is null or length(photo_path) <= 300);
comment on column public.hr_employees.photo_path is 'Reference photo (a selfie the admin chose; never deleted) shown beside each check-in selfie (0073).';

do $$
declare t text;
begin
  foreach t in array array['attendance_places', 'office_days'] loop
    execute format('create trigger aa_tenant_stamp before insert or update of tenant_id on public.%I for each row execute function public.tenant_stamp()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy definer_tenant_fence on public.%I for all to app_definer using (tenant_id = (select public.current_tenant_id())) with check (tenant_id = (select public.current_tenant_id()))', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to app_definer', t);
  end loop;
end $$;
create policy attendance_places_select on public.attendance_places for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and public.is_active_user());
create policy office_days_select on public.office_days for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and (user_id = (select auth.uid()) or public.has_role('super_admin') or public.has_role('manager')));

-- -----------------------------------------------------------------------------
-- 2. Helpers
-- -----------------------------------------------------------------------------
-- An admin who may change attendance: Super Admin, or a Manager who is not view only.
create or replace function public.office_admin_ok()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tenant_members m
                  where m.tenant_id = public.current_tenant_id() and m.user_id = auth.uid() and m.is_active
                    and (m.role = 'super_admin' or (m.role = 'manager' and not m.view_only)))
$$;

-- Must this person check in at the office on this day? Salesman or Manager, the
-- business has an office place, and it is his working day (HR).
create or replace function public.office_required(p_tenant uuid, p_user uuid, p_day date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tenant_members m where m.tenant_id = p_tenant and m.user_id = p_user and m.is_active
                    and m.role in ('salesman', 'manager'))
     and exists (select 1 from public.attendance_places a where a.tenant_id = p_tenant and a.is_active)
     and public.notif_works_on(p_tenant, p_user, p_day)
$$;

-- The nearest active office place and how far it is.
create or replace function public.office_nearest(p_tenant uuid, p_lat numeric, p_lng numeric,
                                                 out place_id uuid, out place_name text, out distance integer, out radius integer)
language sql stable security definer set search_path = public as $$
  select a.id, a.name, round(public.distance_m(p_lat, p_lng, a.latitude, a.longitude))::integer, a.radius_m
    from public.attendance_places a
   where a.tenant_id = p_tenant and a.is_active
   order by public.distance_m(p_lat, p_lng, a.latitude, a.longitude) limit 1
$$;

-- Kilometres of a day: office in, positions and shop visits while checked in, office out.
create or replace function public.office_day_km(p_day uuid)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare
  d public.office_days%rowtype; v_m numeric := 0; p record;
  v_lat numeric; v_lng numeric; v_seg numeric;
begin
  select * into d from public.office_days where id = p_day;
  if d.id is null or d.checkin_at is null then return null; end if;
  for p in
    select * from (
      select d.checkin_at as at, d.checkin_latitude as lat, d.checkin_longitude as lng, coalesce(d.checkin_accuracy_m, 0) as acc
      union all
      select l.recorded_at, l.latitude, l.longitude, coalesce(l.accuracy_m, 0) from public.salesman_locations l
       where l.salesman_id = d.user_id and l.tenant_id = d.tenant_id
         and l.recorded_at between d.checkin_at and coalesce(d.checkout_at, now())
      union all
      select d.checkout_at, d.checkout_latitude, d.checkout_longitude, coalesce(d.checkout_accuracy_m, 0) where d.checkout_at is not null
    ) x where lat is not null and lng is not null and acc <= 150
    order by at
  loop
    if v_lat is not null then
      v_seg := public.distance_m(v_lat, v_lng, p.lat, p.lng);
      continue when v_seg < 30;   -- GPS jitter
      v_m := v_m + v_seg;
    end if;
    v_lat := p.lat; v_lng := p.lng;
  end loop;
  return round(v_m / 1000, 1);
end $$;

-- What the person sees: today's state (the app's lock and banner).
create or replace function public.office_day_state()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_t uuid := public.current_tenant_id(); v_day date := public.notif_today(); d public.office_days%rowtype; v_role text;
begin
  if auth.uid() is null or not public.is_active_user() then raise exception 'Not signed in' using errcode = '42501'; end if;
  v_role := public.notif_actor_role(v_t);
  select * into d from public.office_days where tenant_id = v_t and user_id = auth.uid() and day = v_day;
  return jsonb_build_object(
    'role', v_role,
    'required', public.office_required(v_t, auth.uid(), v_day),
    'places', exists (select 1 from public.attendance_places where tenant_id = v_t and is_active),
    'day', v_day,
    'id', d.id, 'status', coalesce(d.status, 'none'), 'start_mode', d.start_mode,
    'checkin_at', d.checkin_at, 'late', coalesce(d.late, false), 'checkout_at', d.checkout_at,
    'place', (select name from public.attendance_places where id = d.checkin_place_id),
    'decision_note', d.decision_note,
    'late_after', (select to_char(late_after, 'HH24:MI') from public.company_settings where tenant_id = v_t));
end $$;
grant execute on function public.office_day_state() to authenticated;

-- May the salesman work in the field at this moment (or at the time an offline
-- order was taken)? True for everyone but salesmen, on days off, and before the
-- business has set an office place.
create or replace function public.office_field_open(p_at timestamptz default null)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_t uuid := public.current_tenant_id(); v_at timestamptz := least(coalesce(p_at, now()), now());
  v_day date := (least(coalesce(p_at, now()), now()) at time zone 'Asia/Kolkata')::date;
begin
  if auth.uid() is null then return false; end if;
  if public.notif_actor_role(v_t) <> 'salesman' or not public.office_required(v_t, auth.uid(), v_day) then return true; end if;
  return exists (select 1 from public.office_days d
                  where d.tenant_id = v_t and d.user_id = auth.uid() and d.day = v_day
                    and d.status in ('in', 'out') and d.checkin_at <= v_at + interval '5 minutes'
                    and (d.checkout_at is null or v_at < d.checkout_at));
end $$;
grant execute on function public.office_field_open(timestamptz) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Check in, check out, positions
-- -----------------------------------------------------------------------------
create or replace function public.office_check_in(p_lat numeric, p_lng numeric, p_accuracy numeric, p_selfie text,
                                                  p_mode text default 'office', p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_t uuid := public.current_tenant_id(); v_day date := public.notif_today(); v_role text;
  d public.office_days%rowtype; n record; v_late boolean := false; v_who text; v_time text;
begin
  if auth.uid() is null or not public.is_active_user() then raise exception 'Not signed in' using errcode = '42501'; end if;
  v_role := public.notif_actor_role(v_t);
  if v_role not in ('salesman', 'manager') then raise exception 'Office check-in is for Salesmen and Managers' using errcode = '42501'; end if;
  if p_mode not in ('office', 'field') or (p_mode = 'field' and v_role <> 'salesman') then
    raise exception 'Unknown check-in' using errcode = '22023';
  end if;
  if not exists (select 1 from public.attendance_places where tenant_id = v_t and is_active) then
    raise exception 'The office location is not set yet. Ask the Super Administrator to add it in HR → Attendance → Office places.' using errcode = 'P0001';
  end if;
  if p_selfie is null or p_selfie !~ '^[\w./-]+$' or length(p_selfie) not between 5 and 300 or p_selfie like '%..%' then raise exception 'Take a selfie first' using errcode = '22023'; end if;
  if p_lat is null or p_lng is null then raise exception 'Turn on location (GPS) and try again' using errcode = '22023'; end if;
  if coalesce(p_accuracy, 0) > 300 then
    raise exception 'Location is not accurate enough (±% m). Wait a few seconds near a window and try again.', round(p_accuracy) using errcode = 'P0001';
  end if;
  select * into d from public.office_days where tenant_id = v_t and user_id = auth.uid() and day = v_day for update;
  if d.status = 'pending' then raise exception 'Your start-from-field request is waiting for approval' using errcode = 'P0001'; end if;
  if d.status in ('in', 'out') then raise exception 'You have already checked in today' using errcode = 'P0001'; end if;

  select * into n from public.office_nearest(v_t, p_lat, p_lng);
  if p_mode = 'office' then
    if n.distance > n.radius then
      raise exception 'You are % m from %. Check in only inside the office.', n.distance, n.place_name using errcode = 'P0001';
    end if;
    v_late := (now() at time zone 'Asia/Kolkata')::time > coalesce((select late_after from public.company_settings where tenant_id = v_t), '11:00');
  elsif length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Write why you are starting from the field' using errcode = '22023';
  end if;

  insert into public.office_days as o (user_id, day, status, start_mode, checkin_at, checkin_latitude, checkin_longitude, checkin_accuracy_m,
                                       checkin_place_id, checkin_distance_m, checkin_selfie, late, field_reason)
  values (auth.uid(), v_day, case when p_mode = 'office' then 'in' else 'pending' end, p_mode, now(), p_lat, p_lng, p_accuracy,
          case when p_mode = 'office' then n.place_id end, n.distance, p_selfie, v_late,
          case when p_mode = 'field' then trim(p_reason) end)
  on conflict (tenant_id, user_id, day) do update
     set status = excluded.status, start_mode = excluded.start_mode, checkin_at = excluded.checkin_at,
         checkin_latitude = excluded.checkin_latitude, checkin_longitude = excluded.checkin_longitude,
         checkin_accuracy_m = excluded.checkin_accuracy_m, checkin_place_id = excluded.checkin_place_id,
         checkin_distance_m = excluded.checkin_distance_m, checkin_selfie = excluded.checkin_selfie, late = excluded.late,
         field_reason = excluded.field_reason, decided_by = null, decided_at = null, decision_note = null, updated_at = now()
  returning * into d;

  v_who := public.notif_name(auth.uid());
  v_time := to_char(now() at time zone 'Asia/Kolkata', 'HH12:MI am');
  if p_mode = 'office' then
    perform public.notify_staff(v_t, array['super_admin', 'manager'], 'office_in',
      format('🏢 %s checked in · %s%s', v_who, v_time, case when v_late then ' · Late' else '' end),
      format('%s · %s m from the office point', n.place_name, n.distance),
      '/hr/attendance/days/' || d.id, case when v_late then 'warning' else 'info' end, 'office_in:' || d.id, auth.uid());
  else
    perform public.notify_staff(v_t, array['super_admin', 'manager'], 'office_field_request',
      format('🚗 %s wants to start from the field', v_who),
      format('%s · %s · %s km from the office. Approve or refuse.', v_time, trim(p_reason), round(n.distance / 1000.0, 1)),
      '/hr/attendance/days/' || d.id, 'warning', 'office_field_request:' || d.id || ':' || extract(epoch from now())::bigint, auth.uid());
  end if;
  return public.office_day_state();
end $$;
grant execute on function public.office_check_in(numeric, numeric, numeric, text, text, text) to authenticated;

create or replace function public.office_check_out(p_lat numeric, p_lng numeric, p_accuracy numeric, p_selfie text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_t uuid := public.current_tenant_id(); v_day date := public.notif_today(); d public.office_days%rowtype; n record; v_outside boolean;
begin
  if auth.uid() is null or not public.is_active_user() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_selfie is null or p_selfie !~ '^[\w./-]+$' or length(p_selfie) not between 5 and 300 or p_selfie like '%..%' then raise exception 'Take a selfie first' using errcode = '22023'; end if;
  if p_lat is null or p_lng is null then raise exception 'Turn on location (GPS) and try again' using errcode = '22023'; end if;
  select * into d from public.office_days where tenant_id = v_t and user_id = auth.uid() and day = v_day for update;
  if d.id is null or d.status <> 'in' then raise exception 'You are not checked in today' using errcode = 'P0001'; end if;
  select * into n from public.office_nearest(v_t, p_lat, p_lng);
  v_outside := n.place_id is null or n.distance > n.radius;
  if v_outside and length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'You are outside the office: write why you are checking out here' using errcode = '22023';
  end if;
  update public.office_days
     set status = 'out', checkout_at = now(), checkout_latitude = p_lat, checkout_longitude = p_lng, checkout_accuracy_m = p_accuracy,
         checkout_place_id = case when v_outside then null else n.place_id end, checkout_distance_m = n.distance,
         checkout_selfie = p_selfie, checkout_outside = v_outside,
         checkout_reason = case when v_outside then trim(p_reason) end, checkout_by = auth.uid(), updated_at = now()
   where id = d.id;
  update public.office_days set km = public.office_day_km(d.id) where id = d.id;
  perform public.office_notify_out(d.id);
  return public.office_day_state();
end $$;
grant execute on function public.office_check_out(numeric, numeric, numeric, text, text) to authenticated;

-- "Checked out" to the admins, with the day in one line.
create or replace function public.office_notify_out(p_day uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  d public.office_days%rowtype; v_mins integer; v_shops integer; v_sold numeric; v_coll numeric; v_parts text[] := array[]::text[];
begin
  select * into d from public.office_days where id = p_day;
  if d.id is null or d.checkout_at is null then return; end if;
  v_mins := round(extract(epoch from d.checkout_at - d.checkin_at) / 60);
  select count(*) into v_shops from public.visits v where v.salesman_id = d.user_id and v.tenant_id = d.tenant_id
     and v.checkin_at is not null and (v.checkin_at at time zone 'Asia/Kolkata')::date = d.day;
  select coalesce(sum(o.grand_total), 0) into v_sold from public.orders o where o.tenant_id = d.tenant_id and o.salesman_id = d.user_id
     and o.status <> 'cancelled' and (o.created_at at time zone 'Asia/Kolkata')::date = d.day;
  select coalesce(sum(p.amount), 0) into v_coll from public.payments p where p.tenant_id = d.tenant_id and p.collected_by = d.user_id
     and p.status not in ('cancelled', 'bounced') and p.payment_date = d.day;
  v_parts := v_parts || format('%s h %s m', v_mins / 60, v_mins % 60);
  if v_shops > 0 then v_parts := v_parts || format('%s shop%s', v_shops, case when v_shops = 1 then '' else 's' end); end if;
  if v_sold > 0 then v_parts := v_parts || ('sold ' || public.inr_text(v_sold)); end if;
  if v_coll > 0 then v_parts := v_parts || ('collected ' || public.inr_text(v_coll)); end if;
  if coalesce(d.km, 0) > 0 then v_parts := v_parts || format('%s km', trim_scale(d.km)); end if;
  if d.checkout_outside then v_parts := v_parts || ('⚠ outside the office: ' || coalesce(d.checkout_reason, '')); end if;
  if d.checkout_by is distinct from d.user_id then v_parts := v_parts || ('checked out by ' || public.notif_name(d.checkout_by)); end if;
  perform public.notify_staff(d.tenant_id, array['super_admin', 'manager'], 'office_out',
    format('🏁 %s checked out · %s', public.notif_name(d.user_id), to_char(d.checkout_at at time zone 'Asia/Kolkata', 'HH12:MI am')),
    array_to_string(v_parts, ' · '), '/hr/attendance/days/' || d.id,
    case when d.checkout_outside then 'warning' else 'success' end,
    'office_out:' || d.id || ':' || extract(epoch from d.checkout_at)::bigint, coalesce(d.checkout_by, d.user_id));
end $$;

-- A position every few minutes while checked in (kilometres, the day's map).
create or replace function public.office_ping(p_lat numeric, p_lng numeric, p_accuracy numeric)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_t uuid := public.current_tenant_id();
begin
  if auth.uid() is null or p_lat is null or p_lng is null or abs(p_lat) > 90 or abs(p_lng) > 180 then return false; end if;
  if public.notif_actor_role(v_t) <> 'salesman' then return false; end if;
  if not exists (select 1 from public.office_days where tenant_id = v_t and user_id = auth.uid() and day = public.notif_today() and status = 'in') then
    return false;
  end if;
  if exists (select 1 from public.salesman_locations where tenant_id = v_t and salesman_id = auth.uid() and source = 'ping'
                and recorded_at > now() - interval '150 seconds') then
    return false;
  end if;
  insert into public.salesman_locations (salesman_id, recorded_at, latitude, longitude, accuracy_m, source)
  values (auth.uid(), now(), p_lat, p_lng, p_accuracy, 'ping');
  return true;
end $$;
grant execute on function public.office_ping(numeric, numeric, numeric) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Admin: approve a field start, start a day, check out, reopen, settings
-- -----------------------------------------------------------------------------
create or replace function public.office_decide_field(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare d public.office_days%rowtype;
begin
  if not public.office_admin_ok() then raise exception 'Only the Super Administrator or a Manager can decide this' using errcode = '42501'; end if;
  select * into d from public.office_days where id = p_id for update;
  if d.id is null or d.status <> 'pending' then raise exception 'This request is not waiting any more' using errcode = 'P0001'; end if;
  update public.office_days set status = case when p_approve then 'in' else 'refused' end, decided_by = auth.uid(), decided_at = now(),
         decision_note = nullif(trim(coalesce(p_note, '')), ''), updated_at = now()
   where id = p_id;
  perform public.notify(d.tenant_id, d.user_id, 'office_field_decided',
    case when p_approve then 'Start from field approved ✅' else 'Start from field not approved' end,
    case when p_approve then 'Your day has started. Good luck today!'
         else coalesce('Note: ' || nullif(trim(coalesce(p_note, '')), '') || '. ', '') || 'Check in at the office to start your day.' end,
    '/m', case when p_approve then 'success' else 'danger' end, 'office_field_decided:' || p_id || ':' || extract(epoch from now())::bigint);
end $$;
grant execute on function public.office_decide_field(uuid, boolean, text) to authenticated;

create or replace function public.office_admin_start(p_user uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_t uuid := public.current_tenant_id(); v_day date := public.notif_today(); v_id uuid;
begin
  if not public.office_admin_ok() then raise exception 'Only the Super Administrator or a Manager can do this' using errcode = '42501'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why' using errcode = '22023'; end if;
  if not exists (select 1 from public.tenant_members where tenant_id = v_t and user_id = p_user and is_active and role in ('salesman', 'manager')) then
    raise exception 'Only for Salesmen and Managers' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.office_days where tenant_id = v_t and user_id = p_user and day = v_day and status in ('in', 'out')) then
    raise exception 'He has already started today' using errcode = 'P0001';
  end if;
  insert into public.office_days (user_id, day, status, start_mode, checkin_at, field_reason, decided_by, decided_at)
  values (p_user, v_day, 'in', 'admin', now(), trim(p_reason), auth.uid(), now())
  on conflict (tenant_id, user_id, day) do update
     set status = 'in', start_mode = 'admin', checkin_at = coalesce(office_days.checkin_at, now()), field_reason = trim(p_reason),
         decided_by = auth.uid(), decided_at = now(), updated_at = now()
  returning id into v_id;
  perform public.notify(v_t, p_user, 'office_field_decided', 'Your day has been started ✅',
    format('Started by %s: %s', public.notif_name(auth.uid()), trim(p_reason)), '/m', 'success', 'office_admin_start:' || v_id);
  return v_id;
end $$;
grant execute on function public.office_admin_start(uuid, text) to authenticated;

create or replace function public.office_admin_check_out(p_id uuid, p_at timestamptz, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare d public.office_days%rowtype;
begin
  if not public.office_admin_ok() then raise exception 'Only the Super Administrator or a Manager can do this' using errcode = '42501'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why' using errcode = '22023'; end if;
  select * into d from public.office_days where id = p_id for update;
  if d.id is null or d.status <> 'in' then raise exception 'This day is not checked in' using errcode = 'P0001'; end if;
  if p_at is null or p_at < d.checkin_at or p_at > now() then
    raise exception 'The check-out time must be after the check-in and not in the future' using errcode = '22023';
  end if;
  update public.office_days set status = 'out', checkout_at = p_at, checkout_by = auth.uid(), checkout_outside = false,
         checkout_reason = trim(p_reason), updated_at = now()
   where id = p_id;
  update public.office_days set km = public.office_day_km(p_id) where id = p_id;
  perform public.notify(d.tenant_id, d.user_id, 'office_field_decided', 'Checked out by the office',
    format('%s checked you out at %s: %s', public.notif_name(auth.uid()), to_char(p_at at time zone 'Asia/Kolkata', 'HH12:MI am DD Mon'), trim(p_reason)),
    '/m', 'info', 'office_admin_out:' || p_id || ':' || extract(epoch from now())::bigint);
  perform public.office_notify_out(p_id);
end $$;
grant execute on function public.office_admin_check_out(uuid, timestamptz, text) to authenticated;

create or replace function public.office_reopen(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare d public.office_days%rowtype;
begin
  if not public.office_admin_ok() then raise exception 'Only the Super Administrator or a Manager can do this' using errcode = '42501'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why' using errcode = '22023'; end if;
  select * into d from public.office_days where id = p_id for update;
  if d.id is null or d.status <> 'out' then raise exception 'Only a checked-out day can be reopened' using errcode = 'P0001'; end if;
  if d.day <> public.notif_today() then raise exception 'Only today can be reopened' using errcode = 'P0001'; end if;
  update public.office_days set status = 'in', checkout_at = null, checkout_latitude = null, checkout_longitude = null,
         checkout_accuracy_m = null, checkout_place_id = null, checkout_distance_m = null, checkout_selfie = null,
         checkout_outside = false, checkout_reason = null, checkout_by = null,
         reopened_by = auth.uid(), reopened_at = now(), reopen_reason = trim(p_reason), updated_at = now()
   where id = p_id;
  perform public.notify(d.tenant_id, d.user_id, 'office_field_decided', 'Your day is open again',
    format('Reopened by %s: %s. Check out again when you are done.', public.notif_name(auth.uid()), trim(p_reason)), '/m', 'info',
    'office_reopen:' || p_id || ':' || extract(epoch from now())::bigint);
end $$;
grant execute on function public.office_reopen(uuid, text) to authenticated;

create or replace function public.set_attendance_place(p_id uuid, p_name text, p_lat numeric, p_lng numeric, p_radius integer, p_active boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.has_role('super_admin') then raise exception 'Only the Super Administrator can change office places' using errcode = '42501'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Give the place a name' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.attendance_places (name, latitude, longitude, radius_m, is_active)
    values (trim(p_name), p_lat, p_lng, coalesce(p_radius, 150), coalesce(p_active, true)) returning id into v_id;
  else
    update public.attendance_places set name = trim(p_name), latitude = p_lat, longitude = p_lng, radius_m = coalesce(p_radius, radius_m),
           is_active = coalesce(p_active, is_active)
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Place not found' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;
grant execute on function public.set_attendance_place(uuid, text, numeric, numeric, integer, boolean) to authenticated;

create or replace function public.set_late_after(p_time time)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('super_admin') then raise exception 'Only the Super Administrator can change this' using errcode = '42501'; end if;
  update public.company_settings set late_after = coalesce(p_time, '11:00') where tenant_id = public.current_tenant_id();
end $$;
grant execute on function public.set_late_after(time) to authenticated;

create or replace function public.set_employee_photo(p_employee uuid, p_path text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.office_admin_ok() then raise exception 'Only the Super Administrator or a Manager can do this' using errcode = '42501'; end if;
  if p_path is not null and (p_path !~ '^[\w./-]+$' or length(p_path) not between 5 and 300 or p_path like '%..%') then raise exception 'Bad photo' using errcode = '22023'; end if;
  update public.hr_employees set photo_path = p_path where id = p_employee;
end $$;
grant execute on function public.set_employee_photo(uuid, text) to authenticated;

create or replace function public.set_member_view_only(p_user uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_t uuid := public.current_tenant_id();
begin
  if not public.has_role('super_admin') then raise exception 'Only the Super Administrator can change this' using errcode = '42501'; end if;
  if not exists (select 1 from public.tenant_members where tenant_id = v_t and user_id = p_user and role = 'manager') then
    raise exception 'View only is for Managers' using errcode = 'P0001';
  end if;
  update public.tenant_members set view_only = coalesce(p_on, false) where tenant_id = v_t and user_id = p_user;
end $$;
grant execute on function public.set_member_view_only(uuid, boolean) to authenticated;

-- Selfies older than a week, every business (the server deletes them from
-- Cloudinary, then marks them). Not owner-rights: run by the server's key.
create or replace function public.office_old_selfies(p_limit integer default 200)
returns table (id uuid, checkin_selfie text, checkout_selfie text)
language plpgsql stable set search_path = public as $$
begin
  if auth.uid() is not null then raise exception 'Server only' using errcode = '42501'; end if;
  return query
  select d.id, d.checkin_selfie, d.checkout_selfie from public.office_days d
   where d.selfies_removed_at is null and d.day < public.notif_today() - 7
     and (d.checkin_selfie is not null or d.checkout_selfie is not null)
   order by d.day limit least(coalesce(p_limit, 200), 500);
end $$;
create or replace function public.office_selfies_removed(p_ids uuid[])
returns integer language plpgsql set search_path = public as $$
declare n integer;
begin
  if auth.uid() is not null then raise exception 'Server only' using errcode = '42501'; end if;
  update public.office_days d
     set checkin_selfie = case when exists (select 1 from public.hr_employees e where e.photo_path = d.checkin_selfie) then d.checkin_selfie end,
         checkout_selfie = case when exists (select 1 from public.hr_employees e where e.photo_path = d.checkout_selfie) then d.checkout_selfie end,
         selfies_removed_at = now()
   where d.id = any (p_ids);
  get diagnostics n = row_count;
  return n;
end $$;

-- -----------------------------------------------------------------------------
-- 5. Scheduled: 8:30 pm "still checked in"; 9:15 am admins' list of yesterday's open days
-- -----------------------------------------------------------------------------
create or replace function public.scheduled_office_notifications(p_tenant uuid, p_kind text)
returns integer language plpgsql security definer set search_path = public as $$
declare d record; v_n integer := 0; v_names text[];
begin
  if p_kind not in ('reminder', 'not_out') then raise exception 'Unknown kind' using errcode = '22023'; end if;
  if auth.uid() is not null then raise exception 'Server only' using errcode = '42501'; end if;
  perform set_config('app.tenant_id', p_tenant::text, true);
  if p_kind = 'reminder' then
    for d in select * from public.office_days where tenant_id = p_tenant and day = public.notif_today() and status = 'in' loop
      perform public.notify(p_tenant, d.user_id, 'office_reminder', 'You are still checked in ⏰',
        'Done for the day? Check out at the office with a selfie. Forgot? Tell the office.', '/m', 'warning', 'office_reminder:' || d.id);
      v_n := v_n + 1;
    end loop;
    return v_n;
  end if;
  select array_agg(public.notif_name(o.user_id) order by 1) into v_names
    from public.office_days o where o.tenant_id = p_tenant and o.day = public.notif_today() - 1 and o.status = 'in';
  if coalesce(cardinality(v_names), 0) = 0 then return 0; end if;
  perform public.notify_staff(p_tenant, array['super_admin', 'manager'], 'office_not_out',
    format('Not checked out yesterday: %s', array_to_string(v_names, ', ')),
    'Open HR → Attendance to check them out with the right time.', '/hr/attendance/days?day=' || (public.notif_today() - 1),
    'warning', 'office_not_out:' || public.notif_today(), null);
  return 1;
end $$;
revoke all on function public.scheduled_office_notifications(uuid, text) from public, anon, authenticated;
grant execute on function public.scheduled_office_notifications(uuid, text) to service_role, postgres;

create or replace function public.run_notification_slot(p_slot text)
returns integer language plpgsql set search_path = public as $$
declare t record; v_n integer := 0; v_kinds text[];
begin
  if auth.uid() is not null then raise exception 'Server only' using errcode = '42501'; end if;
  v_kinds := case p_slot when 'evening_close' then array['incentive', 'summary']
                         when 'office_morning' then array['office_morning', 'office:not_out']
                         when 'office_reminder' then array['office:reminder']
                         else array[p_slot] end;
  for t in select id from public.tenants where status in ('trial', 'active') loop
    for i in 1 .. cardinality(v_kinds) loop
      begin
        if v_kinds[i] like 'office:%' then
          v_n := v_n + public.scheduled_office_notifications(t.id, substr(v_kinds[i], 8));
        else
          v_n := v_n + public.scheduled_notifications(t.id, v_kinds[i]);
        end if;
      exception when others then
        raise warning 'notifications % for %: %', v_kinds[i], t.id, sqlerrm;
      end;
    end loop;
  end loop;
  return v_n;
end $$;

-- -----------------------------------------------------------------------------
-- 6. View only: no change by a view-only Manager on any business table
-- -----------------------------------------------------------------------------
create or replace function public.is_view_only()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tenant_members m where m.tenant_id = public.current_tenant_id() and m.user_id = auth.uid()
                    and m.role = 'manager' and m.is_active and m.view_only)
$$;
grant execute on function public.is_view_only() to authenticated;

create or replace function public.view_only_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and public.is_view_only() then
    raise exception 'You have view-only access' using errcode = '42501';
  end if;
  return null;
end $$;

-- His own leave and his own expenses only (no decisions).
create or replace function public.view_only_own_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_status text;
begin
  if auth.uid() is null or not public.is_view_only() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_table_name = 'hr_leaves' then
    select e.user_id into v_owner from public.hr_employees e where e.id = (case when tg_op = 'DELETE' then old.employee_id else new.employee_id end);
    v_status := case when tg_op = 'DELETE' then 'cancelled' else new.status end;
    if v_owner is distinct from auth.uid() or v_status not in ('pending', 'cancelled') then
      raise exception 'You have view-only access' using errcode = '42501';
    end if;
  else
    v_owner := case when tg_op = 'DELETE' then old.employee_id else new.employee_id end;
    if v_owner is distinct from auth.uid() then raise exception 'You have view-only access' using errcode = '42501'; end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- Tables a view-only Manager still writes: his check-in, notifications and
-- device; the audit trail; numbers and journal written by his own expenses.
create or replace function public.view_only_exempt_tables()
returns text[] language sql immutable as $$
  select array['audit_log', 'device_sessions', 'notifications', 'notification_settings', 'push_subscriptions', 'salesman_locations',
               'office_days', 'number_series', 'journal_entries', 'journal_lines', 'expense_events', 'hr_leaves', 'expenses']
$$;

do $$
declare t text;
begin
  for t in select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
            where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> all (public.view_only_exempt_tables()) loop
    execute format('create trigger zz_view_only before insert or update or delete or truncate on public.%I for each statement execute function public.view_only_guard()', t);
  end loop;
  execute 'create trigger zz_view_only_own before insert or update or delete on public.hr_leaves for each row execute function public.view_only_own_guard()';
  execute 'create trigger zz_view_only_own before insert or update or delete on public.expenses for each row execute function public.view_only_own_guard()';
end $$;

-- -----------------------------------------------------------------------------
-- 7. Owners and the clock
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.office_admin_ok() owner to app_definer;
alter function public.office_required(uuid, uuid, date) owner to app_definer;
alter function public.office_nearest(uuid, numeric, numeric) owner to app_definer;
alter function public.office_day_km(uuid) owner to app_definer;
alter function public.office_day_state() owner to app_definer;
alter function public.office_field_open(timestamptz) owner to app_definer;
alter function public.office_check_in(numeric, numeric, numeric, text, text, text) owner to app_definer;
alter function public.office_check_out(numeric, numeric, numeric, text, text) owner to app_definer;
alter function public.office_notify_out(uuid) owner to app_definer;
alter function public.office_ping(numeric, numeric, numeric) owner to app_definer;
alter function public.office_decide_field(uuid, boolean, text) owner to app_definer;
alter function public.office_admin_start(uuid, text) owner to app_definer;
alter function public.office_admin_check_out(uuid, timestamptz, text) owner to app_definer;
alter function public.office_reopen(uuid, text) owner to app_definer;
alter function public.set_attendance_place(uuid, text, numeric, numeric, integer, boolean) owner to app_definer;
alter function public.set_late_after(time) owner to app_definer;
alter function public.set_employee_photo(uuid, text) owner to app_definer;
alter function public.set_member_view_only(uuid, boolean) owner to app_definer;
alter function public.scheduled_office_notifications(uuid, text) owner to app_definer;
alter function public.is_view_only() owner to app_definer;
alter function public.view_only_guard() owner to app_definer;
alter function public.view_only_own_guard() owner to app_definer;
revoke create on schema public from app_definer;

revoke all on function public.office_admin_ok(), public.office_required(uuid, uuid, date), public.office_nearest(uuid, numeric, numeric),
  public.office_day_km(uuid), public.office_notify_out(uuid), public.view_only_guard(), public.view_only_own_guard()
  from public, anon, authenticated;
revoke all on function public.office_old_selfies(integer), public.office_selfies_removed(uuid[]) from public, anon, authenticated;
grant execute on function public.office_old_selfies(integer), public.office_selfies_removed(uuid[]) to service_role;
revoke all on function public.office_day_state(), public.office_field_open(timestamptz), public.office_check_in(numeric, numeric, numeric, text, text, text),
  public.office_check_out(numeric, numeric, numeric, text, text), public.office_ping(numeric, numeric, numeric),
  public.office_decide_field(uuid, boolean, text), public.office_admin_start(uuid, text), public.office_admin_check_out(uuid, timestamptz, text),
  public.office_reopen(uuid, text), public.set_attendance_place(uuid, text, numeric, numeric, integer, boolean), public.set_late_after(time),
  public.set_employee_photo(uuid, text), public.set_member_view_only(uuid, boolean), public.is_view_only() from public, anon;

do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('dms-notify-office-reminder', '0 15 * * *', 'select public.run_notification_slot(''office_reminder'')');   -- 20:30
  end if;
exception when others then raise notice 'pg_cron: %', sqlerrm;
end $$;

-- -----------------------------------------------------------------------------
-- 8. Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0073 check failed: owner-rights function outside the fence';
  end if;
  if exists (select 1 from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
              where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> all (public.view_only_exempt_tables())
                and not exists (select 1 from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'zz_view_only')) then
    raise exception '0073 check failed: a business table without the view-only guard';
  end if;
  if exists (select 1 from public.tenant_members where view_only) or exists (select 1 from public.office_days)
     or exists (select 1 from public.attendance_places) then
    raise exception '0073 check failed: everything starts empty / off';
  end if;
end $$;
