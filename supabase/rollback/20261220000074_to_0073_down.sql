-- Rollback 0074 (two devices for a Super Admin) -> 0073.
-- A Super Admin signed in on two devices keeps only the most recently used one
-- (the other is ended as 'replaced' and signs out on its next screen); then the
-- one-active-sign-in index and 0056's device_check / device_claim come back.

update public.device_sessions d set ended_at = now(), end_reason = 'replaced', ended_by = d.user_id
 where d.ended_at is null
   and exists (select 1 from public.device_sessions o
                where o.tenant_id = d.tenant_id and o.user_id = d.user_id and o.ended_at is null
                  and (o.last_seen_at, o.id) > (d.last_seen_at, d.id));

drop index public.device_sessions_active;
create unique index device_sessions_one_active on public.device_sessions (tenant_id, user_id) where ended_at is null;

drop function public.device_claim(text, uuid);
drop function public.device_limit();

-- 0056's versions, word for word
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

grant create on schema public to app_definer;
alter function public.device_check(text) owner to app_definer;
alter function public.device_claim(text) owner to app_definer;
revoke create on schema public from app_definer;
