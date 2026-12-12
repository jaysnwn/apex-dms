-- =============================================================================
-- Per-business settings for a second business (0054)
--
-- Asked by Jay 12 Dec 2026: set up CONQRETE CORP PRIVATE LIMITED as its own
-- business on the DMS to bill its distributors. Two of Apex's choices were
-- written into the app as rules for everyone; they become settings of each
-- business (Admin -> Company):
--   * company_settings.payment_methods: how its customers pay. NULL = cash and
--     UPI (Apex's rule since 21 Nov 2026). CONQRETE: cash, UPI, bank transfer,
--     cheque.
--   * company_settings.customer_term: what its customers are called on
--     screens. NULL = "retailer" (Apex). CONQRETE: "distributor".
-- NULL keeps every existing business exactly as it is today: nothing is
-- written into Apex's row, so its settings, snapshot and behaviour are
-- unchanged. No function changes.
--   * brands.code may now be 2 to 4 letters or digits (was exactly 2), so
--     CONQRETE Corp's invoices can run as CQC/26-27/00001 while Apex's
--     CONQRETE invoices keep CQ/26-27/…. Existing codes stay as they are.
--
-- Rollback: supabase/rollback/20261212000054_to_0053_down.sql
-- =============================================================================

alter table public.company_settings
  add column payment_methods public.payment_method[],
  add column customer_term text;

alter table public.company_settings
  add constraint company_settings_payment_methods_check
    check (payment_methods is null
           or (cardinality(payment_methods) between 1 and 4
               and array_position(payment_methods, null) is null)),
  add constraint company_settings_customer_term_check
    check (customer_term is null or customer_term in ('retailer', 'distributor'));

alter table public.brands drop constraint brands_code_format;
alter table public.brands add constraint brands_code_format check (code ~ '^[A-Z0-9]{2,4}$');

comment on column public.company_settings.payment_methods is
  'How this business''s customers pay. NULL = cash and UPI.';
comment on column public.company_settings.customer_term is
  'What this business calls its customers on screens: retailer or distributor. NULL = retailer.';

-- Check
do $$
begin
  if exists (select 1 from public.company_settings where payment_methods is not null or customer_term is not null) then
    raise exception '0054 check failed: existing businesses must keep their settings (NULL)';
  end if;
end $$;
