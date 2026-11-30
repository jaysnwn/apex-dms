-- =============================================================================
-- ROLLBACK of 0041 back to 0040. Run as ONE transaction.
--
-- The five edit functions are removed, invoice lines go back to plain
-- append-only, and the invoice guard to its 0031 text.
-- NOT undone: edits already made stay (new dates, edited lines and totals, the
-- stock movements and payment re-allocations they caused, and their audit_log
-- rows). They are ordinary, consistent data under 0040.
-- =============================================================================
drop function if exists public.change_invoice_date(uuid, date, text);
drop function if exists public.edit_invoice(uuid, jsonb, text, boolean);
drop function if exists public.change_payment_date(uuid, date, text);
drop function if exists public.change_purchase_dates(uuid, date, date, text);
drop function if exists public.change_supplier_payment_date(uuid, date, text);

drop trigger if exists invoice_lines_frozen on public.invoice_lines;
create trigger invoice_lines_frozen before update or delete on public.invoice_lines
  for each row execute function public.prevent_mutation();
drop function if exists public.guard_invoice_lines();

create or replace function public.guard_invoice_update()
returns trigger
language plpgsql
set search_path = public
as $function$
declare v_free text[] := array['status','cancelled_at','cancelled_by','cancel_reason'];
begin
  if current_setting('apex.invoice_terms_change', true) = 'on' then
    v_free := v_free || array['credit_days','due_date'];
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception 'Issued invoices cannot be edited; use cancellation or a credit note' using errcode = 'P0001';
  end if;
  if old.status = 'cancelled' then
    raise exception 'Invoice % is already cancelled', old.invoice_no using errcode = 'P0001';
  end if;
  return new;
end $function$;
