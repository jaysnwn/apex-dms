-- One device at a time for everyone (0056)
--
-- 0049 held only salesmen to one phone. Jay (12 Dec 2026): every login —
-- Super Admin, Manager, Office / Billing, Warehouse, Salesman and the CA —
-- works on one device at a time, exactly like the salesman app:
--   * the first device a login opens on becomes its device in use;
--   * opening it on another device asks first ("Log out there, use this
--     device"), and taking over signs the old device out on its next screen;
--   * signing out frees the slot;
--   * a Manager or Super Admin can end anyone's sign-in from Users (device_reset),
--     but only a Super Admin can end a Super Admin's.
-- The device in use stays signed in until the person signs out (the app sets
-- its keep-signed-in cookie once device_check says "ok"; no database part).
--
-- Only the three function bodies change. device_sessions, device_sign_out and
-- current_auth_session are unchanged. Existing rows stay valid: a salesman's
-- phone in use stays in use; an office login simply claims a slot on its next
-- screen (or is asked, when the same login is open on two devices).

create or replace function public.device_check(p_label text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_sid  text := public.current_auth_session();
  v_mine public.device_sessions%rowtype;
  v_act  public.device_sessions%rowtype;
begin
  -- 0056: any active member, the CA included (is_active_user() leaves the CA out)
  if v_uid is null or public.current_app_role() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  -- 0056: every role (0049: salesmen only)
  if v_sid is null then
    return jsonb_build_object('status', 'ok');
  end if;
  select * into v_mine from public.device_sessions where user_id = v_uid and session_id = v_sid;
  if found then
    if v_mine.ended_at is null then
      if v_mine.last_seen_at < now() - interval '2 minutes' then
        update public.device_sessions set last_seen_at = now() where id = v_mine.id;
      end if;
      return jsonb_build_object('status', 'ok');
    end if;
    select * into v_act from public.device_sessions where user_id = v_uid and ended_at is null;
    return jsonb_build_object('status', 'replaced', 'reason', v_mine.end_reason,
                              'device', v_act.device_label, 'at', v_mine.ended_at);
  end if;
  select * into v_act from public.device_sessions where user_id = v_uid and ended_at is null;
  if not found then
    insert into public.device_sessions (user_id, session_id, device_label)
    values (v_uid, v_sid, left(nullif(trim(p_label), ''), 120))
    on conflict do nothing;
    if found then return jsonb_build_object('status', 'ok', 'claimed', true); end if;
    select * into v_act from public.device_sessions where user_id = v_uid and ended_at is null;
  end if;
  return jsonb_build_object('status', 'other', 'device', v_act.device_label, 'last_seen', v_act.last_seen_at, 'since', v_act.created_at);
end $$;
revoke all on function public.device_check(text) from public, anon;
grant execute on function public.device_check(text) to authenticated;

create or replace function public.device_claim(p_label text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_sid text := public.current_auth_session();
begin
  -- 0056: any active member, the CA included (is_active_user() leaves the CA out)
  if v_uid is null or public.current_app_role() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  -- 0056: every role (0049: salesmen only)
  if v_sid is null then return; end if;
  if exists (select 1 from public.device_sessions where user_id = v_uid and session_id = v_sid and ended_at is not null) then
    raise exception 'This sign-in has ended. Sign in again.' using errcode = '42501', hint = 'SESSION_ENDED';
  end if;
  perform pg_advisory_xact_lock(hashtext('device:' || v_uid::text));
  update public.device_sessions
     set ended_at = now(), end_reason = 'replaced', ended_by = v_uid
   where user_id = v_uid and ended_at is null and session_id <> v_sid;
  insert into public.device_sessions (user_id, session_id, device_label)
  values (v_uid, v_sid, left(nullif(trim(p_label), ''), 120))
  on conflict (tenant_id, user_id, session_id) do update set last_seen_at = now();
end $$;
revoke all on function public.device_claim(text) from public, anon;
grant execute on function public.device_claim(text) to authenticated;

-- The office ends a person's sign-in (lost or changed device). A Manager cannot
-- end a Super Admin's.
create or replace function public.device_reset(p_user uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Manager can sign a device out' using errcode = '42501';
  end if;
  if not public.has_role('super_admin') and exists (
    select 1 from public.tenant_members tm
     where tm.tenant_id = public.current_tenant_id() and tm.user_id = p_user and tm.role = 'super_admin'
  ) then
    raise exception 'Only a Super Admin can sign a Super Admin out' using errcode = '42501';
  end if;
  update public.device_sessions
     set ended_at = now(), end_reason = 'reset', ended_by = auth.uid()
   where user_id = p_user and ended_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.device_reset(uuid) from public, anon;
grant execute on function public.device_reset(uuid) to authenticated;

-- create or replace keeps the owner; set it anyway so this file stands alone.
grant create on schema public to app_definer;
alter function public.device_check(text) owner to app_definer;
alter function public.device_claim(text) owner to app_definer;
alter function public.device_reset(uuid) owner to app_definer;
revoke create on schema public from app_definer;

do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0056 check failed: owner-rights function outside the fence';
  end if;
end $$;
