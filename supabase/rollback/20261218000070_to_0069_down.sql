-- Rollback 0070 (Office TV sales screen) -> 0069.
-- The TV logins stay in auth.users (switched off in profiles); delete them by hand if wanted.
do $do$
begin
  if to_regclass('realtime.messages') is not null then
    drop policy if exists "tv screens hear their own channel" on realtime.messages;
  end if;
end
$do$;
drop trigger zz_tv_on_order on public.orders;

drop function public.tv_attach_login(uuid, text);
drop function public.tv_my_topic();
drop function public.tv_on_order();
drop function public.tv_snapshot();

drop table public.tv_screens;

-- The owner-rights allowlist as 0066 left it.
create or replace function public.platform_definer_allowlist()
returns setof text language sql immutable set search_path = public as $$
  select unnest(array[
    'current_tenant_id', 'is_platform_admin', 'my_tenants',            -- decide the tenant
    'is_tenant_member',
    'current_app_role', 'has_role', 'is_active_user',                  -- role in that tenant
    'handle_new_user', 'profile_sync_membership', 'guard_last_owner',  -- identity + membership
    'tenant_stamp', 'audit_row', 'audit_log_tenant_default',           -- stamp / audit every row
    'storage_object_tenant', 'storage_user_folder',                    -- storage paths
    'tenant_public_profile',                                           -- branded login page
    'member_tenant_count', 'find_user_id_by_email',                    -- not callable from the API
    'system_health', 'report_app_error',                               -- ops (0025)
    'rate_limit_hit',                                                  -- rate limits (0027)
    'group_invoice_feed',                                              -- 0066, not callable from the API
    'rls_auto_enable'                                                  -- Supabase-managed
  ])
$$;
revoke all on function public.platform_definer_allowlist() from public, anon, authenticated;
