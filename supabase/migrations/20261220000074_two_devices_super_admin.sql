-- =============================================================================
-- Two devices for a Super Admin (0074)
--
-- Asked by Jay 20 Dec 2026: every login works on one device at a time (0056),
-- but a Super Admin uses the DMS on his phone and his PC, so a Super Admin can
-- be signed in on two devices at once. Everyone else stays at one.
--   * device_limit(): 2 for a Super Admin of this business, else 1.
--   * device_check(): a new device is taken without asking while the person is
--     under his limit; at the limit it is asked as before ("other"), now with
--     the list of devices in use ('devices') so he can choose which to log out.
--   * device_claim(label, replace): logs out the chosen device (replace), or the
--     least recently used ones, so the person stays within his limit.
--   * The "one active sign-in per person" index becomes a plain index; the limit
--     is kept by the functions under a per-person lock.
-- device_reset (Users → Sign out device) still ends every device of the person.
--
-- Rollback: supabase/rollback/20261220000074_to_0073_down.sql
-- =============================================================================

drop index public.device_sessions_one_active;
create index device_sessions_active on public.device_sessions (tenant_id, user_id) where ended_at is null;

create or replace function public.device_limit()
returns integer language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from public.tenant_members m
                            where m.tenant_id = public.current_tenant_id() and m.user_id = auth.uid()
                              and m.is_active and m.role = 'super_admin') then 2 else 1 end
$$;
revoke all on function public.device_limit() from public, anon;
grant execute on function public.device_limit() to authenticated;

create or replace function public.device_check(p_label text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_sid   text := public.current_auth_session();
  v_mine  public.device_sessions%rowtype;
  v_act   public.device_sessions%rowtype;
  v_limit integer;
begin
  -- 0056: any active member, the CA included (is_active_user() leaves the CA out)
  if v_uid is null or public.current_app_role() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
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
    select * into v_act from public.device_sessions where user_id = v_uid and ended_at is null order by last_seen_at desc limit 1;
    return jsonb_build_object('status', 'replaced', 'reason', v_mine.end_reason,
                              'device', v_act.device_label, 'at', v_mine.ended_at);
  end if;
  -- 0074: a new device is taken without asking while under the limit (2 for a Super Admin)
  v_limit := public.device_limit();
  perform pg_advisory_xact_lock(hashtext('device:' || v_uid::text));
  if (select count(*) from public.device_sessions where user_id = v_uid and ended_at is null) < v_limit then
    insert into public.device_sessions (user_id, session_id, device_label)
    values (v_uid, v_sid, left(nullif(trim(p_label), ''), 120))
    on conflict do nothing;
    return jsonb_build_object('status', 'ok', 'claimed', true);
  end if;
  select * into v_act from public.device_sessions where user_id = v_uid and ended_at is null order by last_seen_at desc limit 1;
  return jsonb_build_object('status', 'other', 'device', v_act.device_label, 'last_seen', v_act.last_seen_at, 'since', v_act.created_at,
    'limit', v_limit,
    'devices', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'device', d.device_label, 'last_seen', d.last_seen_at, 'since', d.created_at)
                                          order by d.last_seen_at desc), '[]'::jsonb)
                  from public.device_sessions d where d.user_id = v_uid and d.ended_at is null));
end $$;

drop function public.device_claim(text);
create or replace function public.device_claim(p_label text default null, p_replace uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_sid   text := public.current_auth_session();
  v_limit integer;
begin
  -- 0056: any active member, the CA included (is_active_user() leaves the CA out)
  if v_uid is null or public.current_app_role() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if v_sid is null then return; end if;
  if exists (select 1 from public.device_sessions where user_id = v_uid and session_id = v_sid and ended_at is not null) then
    raise exception 'This sign-in has ended. Sign in again.' using errcode = '42501', hint = 'SESSION_ENDED';
  end if;
  v_limit := public.device_limit();
  perform pg_advisory_xact_lock(hashtext('device:' || v_uid::text));
  -- 0074: the device he chose to log out
  if p_replace is not null then
    update public.device_sessions set ended_at = now(), end_reason = 'replaced', ended_by = v_uid
     where id = p_replace and user_id = v_uid and ended_at is null and session_id <> v_sid;
  end if;
  -- then keep at most (limit - 1) other devices: the most recently used stay
  update public.device_sessions set ended_at = now(), end_reason = 'replaced', ended_by = v_uid
   where user_id = v_uid and ended_at is null and session_id <> v_sid
     and id not in (select d.id from public.device_sessions d
                     where d.user_id = v_uid and d.ended_at is null and d.session_id <> v_sid
                     order by d.last_seen_at desc limit greatest(v_limit - 1, 0));
  insert into public.device_sessions (user_id, session_id, device_label)
  values (v_uid, v_sid, left(nullif(trim(p_label), ''), 120))
  on conflict (tenant_id, user_id, session_id) do update set last_seen_at = now();
end $$;
revoke all on function public.device_claim(text, uuid) from public, anon;
grant execute on function public.device_claim(text, uuid) to authenticated;

grant create on schema public to app_definer;
alter function public.device_limit() owner to app_definer;
alter function public.device_check(text) owner to app_definer;
alter function public.device_claim(text, uuid) owner to app_definer;
revoke create on schema public from app_definer;

do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0074 check failed: owner-rights function outside the fence';
  end if;
end $$;
