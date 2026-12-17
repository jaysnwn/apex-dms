-- Rollback 0065 (purchases from our other businesses) -> 0064.
-- Refuses while any purchase was made from another business's invoice.
do $$
begin
  if exists (select 1 from public.purchases where source_invoice_id is not null) then
    raise exception 'Rollback refused: purchases were made from other businesses'' invoices';
  end if;
end $$;

drop function public.purchase_from_group_invoice(uuid, uuid, uuid);
drop function public.group_invoices();
drop function public.group_invoice_feed(uuid, text, uuid);

create or replace function public.platform_definer_allowlist()
returns setof text language sql immutable as $$
  select unnest(array[
    'current_tenant_id', 'is_platform_admin', 'my_tenants',            -- decide the tenant
    'is_tenant_member',
    'current_app_role', 'has_role', 'is_active_user',                  -- role in that tenant
    'handle_new_user', 'profile_sync_membership', 'guard_last_owner',  -- identity + membership
    'tenant_stamp', 'audit_row', 'audit_log_tenant_default',           -- stamp / audit every row
    'storage_object_tenant', 'storage_user_folder',                    -- storage paths
    'tenant_public_profile',                                           -- branded login page
    'member_tenant_count', 'find_user_id_by_email',                    -- not callable from the API
    'system_health',                                                   -- sizes (0025)
    'report_app_error',                                                -- checks membership before any business is chosen (0025)
    'rate_limit_hit',                                                  -- server only, before sign-in (0027)
    'rls_auto_enable'                                                  -- Supabase-managed
  ])
$$;
revoke all on function public.platform_definer_allowlist() from public, anon, authenticated;
alter function public.platform_definer_allowlist() set search_path = public;

drop index public.purchases_source_invoice_key;
alter table public.purchases drop column source_invoice_no;
alter table public.purchases drop column source_invoice_id;
