-- =============================================================================
-- ROLLBACK of 0051 back to 0050. Run as ONE transaction.
-- The Command Center only reads; dropping its function changes no data.
-- =============================================================================
drop function public.command_center(date, date, uuid);
