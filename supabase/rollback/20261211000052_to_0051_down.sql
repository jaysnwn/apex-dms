-- =============================================================================
-- ROLLBACK of 0052 back to 0051. Run as ONE transaction.
-- The Command Center only reads; dropping its function changes no data.
-- =============================================================================
drop function public.command_center(date, date, uuid);
