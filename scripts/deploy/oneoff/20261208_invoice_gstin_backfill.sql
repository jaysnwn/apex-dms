-- =============================================================================
-- One-off, 8-Dec-2026: invoices issued before their shop's GST number was added
-- get that number (the rule migration 0044 applies from now on).
--
-- Run ONCE on production, after migration 0044 and a backup taken the same
-- hour, as ONE transaction. It refuses to commit unless:
--   * 0044 is in place (guard + retailer trigger),
--   * it changes exactly the number of invoices counted just before
--     (v_expected below — set it from the dry count),
--   * no invoice amount, date or tax split changed, only the GST number in the
--     shop copy (the 0044 guard enforces this per row as well),
--   * afterwards no active invoice differs from its shop's GST number.
-- Cancelled invoices are left as they are. Every invoice update is logged by
-- audit_row as usual.
--
-- Dry count:
--   select count(*) from public.invoices i join public.retailers r on r.id = i.retailer_id
--    where r.gstin is not null and i.status <> 'cancelled'
--      and (i.retailer_snapshot ->> 'gstin') is distinct from r.gstin;
-- Rehearsed on a copy of production (run 48022874654): 23 invoices, sales,
-- payments, stock and balances identical.
-- =============================================================================
begin;
do $$
declare
  v_expected constant integer := 23;
  v_n integer;
  v_money_before text;
  v_money_after text;
begin
  if not exists (select 1 from pg_trigger where tgrelid = 'public.retailers'::regclass and tgname = 'retailers_invoice_gstin') then
    raise exception 'Migration 0044 is not applied';
  end if;

  select md5(string_agg(concat_ws('|', id, invoice_date, due_date, is_igst, place_of_supply, subtotal, discount_total,
                                  taxable_total, cgst_total, sgst_total, igst_total, round_off, grand_total, status), ',' order by id))
    into v_money_before from public.invoices;

  perform set_config('apex.invoice_gstin_sync', 'on', true);
  update public.invoices i
     set retailer_snapshot = jsonb_set(i.retailer_snapshot, '{gstin}', to_jsonb(r.gstin))
    from public.retailers r
   where r.id = i.retailer_id
     and r.gstin is not null
     and i.status <> 'cancelled'
     and (i.retailer_snapshot ->> 'gstin') is distinct from r.gstin;
  get diagnostics v_n = row_count;
  perform set_config('apex.invoice_gstin_sync', 'off', true);

  if v_n <> v_expected then
    raise exception 'Expected % invoices, would change %; nothing saved', v_expected, v_n;
  end if;

  select md5(string_agg(concat_ws('|', id, invoice_date, due_date, is_igst, place_of_supply, subtotal, discount_total,
                                  taxable_total, cgst_total, sgst_total, igst_total, round_off, grand_total, status), ',' order by id))
    into v_money_after from public.invoices;
  if v_money_after is distinct from v_money_before then
    raise exception 'An invoice amount, date or tax split changed; nothing saved';
  end if;

  if exists (select 1 from public.invoices i join public.retailers r on r.id = i.retailer_id
              where r.gstin is not null and i.status <> 'cancelled'
                and (i.retailer_snapshot ->> 'gstin') is distinct from r.gstin) then
    raise exception 'Some invoices still differ from their shop''s GST number; nothing saved';
  end if;

  raise notice 'GST number added to % invoices', v_n;
end $$;
commit;
