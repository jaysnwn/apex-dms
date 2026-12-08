-- =============================================================================
-- An invoice's GST number follows the shop's profile (0044)
--
-- Problem (8-Dec-2026): an invoice keeps a copy of the shop's details from the
-- moment it was issued (invoices.retailer_snapshot). When a shop's GST number
-- was added to its profile later, the invoices made before still showed
-- "Unregistered" on screen and on the PDF.
--
-- Rule from now on: when a shop's GST number is added or changed, every
-- invoice of that shop that is not cancelled gets the new number in its copy.
-- Both brands' invoices are updated (a BLUEI invoice still prints no GST
-- number; the PDF hides it for a non-GST brand).
--
-- Only the GST number moves. Name, address, state, place of supply, IGST /
-- CGST+SGST and every amount stay as issued.
-- Removing a shop's GST number does NOT clear it from older invoices: they
-- were issued while the shop was registered.
--
-- The invoice guard frees retailer_snapshot only inside the sync (transaction-
-- local 'apex.invoice_gstin_sync', the same way 0016 / 0041 free other
-- columns), and even then refuses any change to the snapshot other than its
-- gstin key. Every invoice update is logged by the existing audit_row trigger.
--
-- Also fixes the invoices already affected: every non-cancelled invoice whose
-- shop now has a GST number gets it.
--
-- Rollback: supabase/rollback/20261208000044_to_0041_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Invoice guard: the sync may change the GST number in the shop copy only
-- -----------------------------------------------------------------------------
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
  -- sync_invoice_gstin() copies the shop's GST number; nothing else in the copy.
  if current_setting('apex.invoice_gstin_sync', true) = 'on' then
    if (new.retailer_snapshot - 'gstin') is distinct from (old.retailer_snapshot - 'gstin') then
      raise exception 'Only the GST number of an issued invoice can follow the shop''s profile' using errcode = 'P0001';
    end if;
    v_free := v_free || array['retailer_snapshot'];
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception 'Issued invoices cannot be edited; use cancellation or a credit note' using errcode = 'P0001';
  end if;
  if old.status = 'cancelled' then
    raise exception 'Invoice % is already cancelled', old.invoice_no using errcode = 'P0001';
  end if;
  return new;
end $function$;

-- -----------------------------------------------------------------------------
-- 2. Shop GST number added or changed → its invoices follow
-- -----------------------------------------------------------------------------
create or replace function public.sync_invoice_gstin()
returns trigger
language plpgsql security definer set search_path = public as $function$
begin
  if new.gstin is null or new.gstin is not distinct from old.gstin then
    return null;
  end if;
  perform set_config('apex.invoice_gstin_sync', 'on', true);
  update public.invoices
     set retailer_snapshot = jsonb_set(retailer_snapshot, '{gstin}', to_jsonb(new.gstin))
   where retailer_id = new.id
     and status <> 'cancelled'
     and (retailer_snapshot ->> 'gstin') is distinct from new.gstin;
  perform set_config('apex.invoice_gstin_sync', 'off', true);
  return null;
end $function$;
revoke all on function public.sync_invoice_gstin() from public, anon, authenticated;

drop trigger if exists retailers_invoice_gstin on public.retailers;
create trigger retailers_invoice_gstin after update of gstin on public.retailers
  for each row execute function public.sync_invoice_gstin();

-- Runs as app_definer (tenant fence, no RLS bypass), like the 0041 functions.
grant create on schema public to app_definer;
alter function public.sync_invoice_gstin() owner to app_definer;
revoke create on schema public from app_definer;

-- -----------------------------------------------------------------------------
-- 3. Invoices already affected: shops whose GST number was added after billing
-- -----------------------------------------------------------------------------
select set_config('apex.invoice_gstin_sync', 'on', true);
update public.invoices i
   set retailer_snapshot = jsonb_set(i.retailer_snapshot, '{gstin}', to_jsonb(r.gstin))
  from public.retailers r
 where r.id = i.retailer_id
   and r.gstin is not null
   and i.status <> 'cancelled'
   and (i.retailer_snapshot ->> 'gstin') is distinct from r.gstin;
select set_config('apex.invoice_gstin_sync', 'off', true);
