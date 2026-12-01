-- =============================================================================
-- ROLLBACK of 0043 (delete invoice). Run as ONE transaction.
-- Independent of 0042 (it touches only confirm_order), so this returns the
-- schema to what it was before 0043 whether or not 0042 is applied.
--
-- delete_invoice is removed; invoices, credit notes and their lines are
-- append-only again (prevent_mutation); invoice lines go back to the 0041 guard.
-- NOT undone: invoices already deleted stay deleted (their stock reversals,
-- re-applied payments and audit_log rows are ordinary data under 0041).
-- =============================================================================
drop function if exists public.delete_invoice(uuid, text, text);

drop trigger if exists invoices_no_delete on public.invoices;
create trigger invoices_no_delete before delete on public.invoices
  for each row execute function public.prevent_mutation();
drop trigger if exists credit_notes_no_delete on public.credit_notes;
create trigger credit_notes_no_delete before delete on public.credit_notes
  for each row execute function public.prevent_mutation();
drop trigger if exists credit_note_lines_frozen on public.credit_note_lines;
create trigger credit_note_lines_frozen before update or delete on public.credit_note_lines
  for each row execute function public.prevent_mutation();
drop function if exists public.guard_document_delete();

-- Invoice lines stay append-only except inside edit_invoice().
create or replace function public.guard_invoice_lines()
returns trigger
language plpgsql
set search_path = public
as $function$
begin
  if current_setting('apex.invoice_edit', true) = 'on' then
    return coalesce(new, old);
  end if;
  raise exception '% rows are append-only; % is not allowed', tg_table_name, lower(tg_op)
    using errcode = 'P0001';
end $function$;
