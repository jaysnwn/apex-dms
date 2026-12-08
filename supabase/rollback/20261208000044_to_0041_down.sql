-- =============================================================================
-- ROLLBACK of 0044 back to 0041. Run as ONE transaction.
--
-- The shop → invoice GST number sync is removed and the invoice guard goes back
-- to its 0041 text.
-- NOT undone: GST numbers already copied onto invoices stay (and their
-- audit_log rows). They are ordinary, consistent data under 0041.
-- =============================================================================
drop trigger if exists retailers_invoice_gstin on public.retailers;
drop function if exists public.sync_invoice_gstin();

create or replace function public.guard_invoice_update()
returns trigger
language plpgsql
set search_path = public
as $function$
declare v_free text[] := array['status','cancelled_at','cancelled_by','cancel_reason'];
begin
  -- change_invoice_terms() may also move the credit period and due date.
  if current_setting('apex.invoice_terms_change', true) = 'on' then
    v_free := v_free || array['credit_days','due_date'];
  end if;
  -- change_invoice_date() moves the invoice date and the due date with it.
  if current_setting('apex.invoice_date_change', true) = 'on' then
    v_free := v_free || array['invoice_date','due_date'];
  end if;
  -- edit_invoice() recalculates the totals from the edited lines.
  if current_setting('apex.invoice_edit', true) = 'on' then
    v_free := v_free || array['subtotal','discount_total','taxable_total','cgst_total','sgst_total','igst_total','round_off','grand_total'];
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception 'Issued invoices cannot be edited; use cancellation or a credit note' using errcode = 'P0001';
  end if;
  if old.status = 'cancelled' then
    raise exception 'Invoice % is already cancelled', old.invoice_no using errcode = 'P0001';
  end if;
  return new;
end $function$;
