-- Rows that belong to no existing business, per table that has a business column.
-- (Until 14 Dec 2026 this checked "only Apex"; production also holds CONQRETE
-- CORP since 12 Dec, so the check is that every row has a real business. That
-- the upgrade moved no row between businesses is proved by "Every existing row
-- unchanged", which compares every column of every row, tenant_id included.)
-- Prints "table:count" lines only for tables with such rows (none = all good),
-- then "info:" lines (shown, not counted), then a final line "tables:<number of tables checked>".
--
-- audit_log keeps tenant_id NULL by design for changes to rows that belong to
-- no business (people's profiles, the businesses list, platform admins;
-- migration 0020). Those are listed as info; any other audit row outside Apex
-- still counts.
create temp table own (tbl text, n bigint);
do $$
declare t text; n bigint;
begin
  for t in select c.relname from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> 'tenants'
              and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
  loop
    if t = 'audit_log' then
      select count(*) into n from public.audit_log a
       where not exists (select 1 from public.tenants t where t.id = a.tenant_id)
         and not (a.tenant_id is null and a.table_name in ('profiles', 'tenants', 'platform_admins'));
    else
      execute format('select count(*) from public.%I x where not exists (select 1 from public.tenants t where t.id = x.tenant_id)', t) into n;
    end if;
    insert into own values (t, n);
  end loop;
end $$;
select tbl || ':' || n from own where n > 0 order by tbl;
select 'info: audit_log rows of no business (' || table_name || ' ' || action || ' ' || to_char(min(changed_at), 'YYYY-MM-DD') || '..' || to_char(max(changed_at), 'YYYY-MM-DD') || '): ' || count(*)
  from public.audit_log
 where tenant_id is null and table_name in ('profiles', 'tenants', 'platform_admins')
 group by table_name, action order by 1;
select 'tables:' || count(*) from own;
