-- Rollback of 0054 (per-business settings): back to 0053.
-- Drops the two settings. Any value a business saved in them is lost
-- (it goes back to cash + UPI and "Retailers").
-- Brand codes go back to exactly 2 characters: this fails while a brand has a
-- longer code (e.g. CONQRETE Corp's CQC); such a business must be removed first.
alter table public.company_settings
  drop constraint company_settings_payment_methods_check,
  drop constraint company_settings_customer_term_check,
  drop column payment_methods,
  drop column customer_term;

alter table public.brands drop constraint brands_code_format;
alter table public.brands add constraint brands_code_format check (code ~ '^[A-Z0-9]{2}$');
