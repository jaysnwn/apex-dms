-- =============================================================================
-- CA (chartered accountant) role — the enum value (0045)
--
-- A new value of an enum cannot be used in the transaction that adds it, so it
-- has its own migration; 0046 builds the CA's access on it.
--
-- Rollback: supabase/rollback/20261208000045_to_0041_down.sql (Postgres cannot
-- drop an enum value; the rollback leaves it unused).
-- =============================================================================
alter type public.app_role add value if not exists 'ca';
