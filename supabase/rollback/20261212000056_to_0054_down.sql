-- Rollback of 0056 (one device at a time for everyone): back to 0049's rules,
-- where only salesmen are held to one phone. Office sign-ins already recorded in
-- device_sessions stay as harmless rows (0049 ignores them for non-salesmen).
-- Independent of 0055, so it applies the same whether or not 0055 is in place.

create or replace function public.device_check(p_label text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_sid  text := public.current_auth_session();
  v_mine public.device_sessions%rowtype;
  v_act  public.device_sessions%rowtype;
begin
  if v_uid is null or not public.is_active_user() then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if v_sid is null or not public.has_role('salesman') then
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
  if v_uid is null or not public.is_active_user() then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if v_sid is null or not public.has_role('salesman') then return; end if;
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

create or replace function public.device_reset(p_user uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Manager can sign a phone out' using errcode = '42501';
  end if;
  update public.device_sessions
     set ended_at = now(), end_reason = 'reset', ended_by = auth.uid()
   where user_id = p_user and ended_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.device_reset(uuid) from public, anon;
grant execute on function public.device_reset(uuid) to authenticated;

grant create on schema public to app_definer;
alter function public.device_check(text) owner to app_definer;
alter function public.device_claim(text) owner to app_definer;
alter function public.device_reset(uuid) owner to app_definer;
revoke create on schema public from app_definer;
