-- =============================================================================
-- ROLLBACK of 0045. Run as ONE transaction, after rolling back 0046.
--
-- Postgres cannot remove a value from an enum. 'ca' stays in public.app_role,
-- unused: 0046's rollback refuses while a CA membership exists, and nothing else
-- refers to the value. Nothing to do here; the file exists so the release
-- tooling finds a rollback for every migration.
-- =============================================================================
do $$
begin
  if exists (select 1 from public.tenant_members where role::text = 'ca') then
    raise exception 'Roll back 0046 first: CA memberships still exist';
  end if;
end $$;
