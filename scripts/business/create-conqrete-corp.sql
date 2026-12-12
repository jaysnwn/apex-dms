-- =============================================================================
-- Create CONQRETE CORP PRIVATE LIMITED as its own business on the DMS.
--
-- Asked by Jay 12 Dec 2026: CONQRETE bills its distributors on the DMS, as a
-- second business next to APEX TRADING CO. Nothing of Apex is read or changed
-- except copying Apex's list of units and expense categories as a start.
-- Needs migration 0054 (business settings).
--
-- Run as the server (Supabase SQL editor / connector), in one transaction,
-- staging first. Before running on production, put the owners' sign-in emails
-- in the owners list below (each must already have a DMS login).
--
-- Company details from the GST registration certificate (REG-06, 23 Mar 2026)
-- and the certificate of incorporation (3 Mar 2026). Phone, email, bank and
-- UPI details are added later in Admin -> Company.
-- =============================================================================
begin;

-- Fixed ids, the same on staging and production.
--   cc000000-…-0000000000cc  the business
--   cc100000-…-000000000001  brand CONQRETE (invoice series CQC/26-27/00001)
--   cc300000-…-000000000001  warehouse
insert into public.tenants (id, slug, display_name, legal_name, business_type, status)
values ('cc000000-0000-4000-8000-0000000000cc', 'conqrete', 'CONQRETE CORP', 'CONQRETE CORP PRIVATE LIMITED', 'brand', 'active');

-- Everything below is written inside the new business.
select set_config('app.tenant_id', 'cc000000-0000-4000-8000-0000000000cc', true);

insert into public.company_settings (legal_name, gstin, state_code, address, doc_prefix, payment_methods, customer_term)
values (
  'CONQRETE CORP PRIVATE LIMITED',
  '27AANCC6149E1ZH',
  '27',
  E'Plot No 80/6, Near Nehru Garden, Near Stadium, Code 122,\nSangamner MIDC, Ahilyanagar, Maharashtra 422605\nCIN U46524PN2026PTC252831 · PAN AANCC6149E',
  'CQC',
  '{bank_transfer,upi,cheque,cash}',
  'distributor'
);

insert into public.units (code, name)
select code, name from public.units where tenant_id = 'a9e70000-0000-4000-8000-000000000001';

insert into public.expense_categories (code, name, receipt_required, route_required, approval_required, auto_approve_limit, sort_order)
select code, name, receipt_required, route_required, approval_required, auto_approve_limit, sort_order
  from public.expense_categories where tenant_id = 'a9e70000-0000-4000-8000-000000000001' and is_active;

insert into public.brands (id, name, code) values ('cc100000-0000-4000-8000-000000000001', 'CONQRETE', 'CQC');
insert into public.warehouses (id, name, address, brand_id)
values ('cc300000-0000-4000-8000-000000000001', 'CONQRETE Sangamner', 'Plot No 80/6, Sangamner MIDC', 'cc100000-0000-4000-8000-000000000001');

-- Owners: Super Admin of the new business, with access to its brand.
-- (Edit this list for production.)
with owners(email) as (values ('qa.admin@staging.dms.test'), ('apex.admin@staging.dms.test')),
     people as (select p.id from public.profiles p join owners o on lower(p.email) = lower(o.email))
insert into public.tenant_members (tenant_id, user_id, role, is_active)
select 'cc000000-0000-4000-8000-0000000000cc', id, 'super_admin', true from people;

insert into public.profile_brands (user_id, brand_id)
select user_id, 'cc100000-0000-4000-8000-000000000001'
  from public.tenant_members where tenant_id = 'cc000000-0000-4000-8000-0000000000cc';

-- Checks
do $$
begin
  if (select count(*) from public.tenant_members where tenant_id = 'cc000000-0000-4000-8000-0000000000cc' and role = 'super_admin') = 0 then
    raise exception 'No owner found: check the owners list (emails must already have a DMS login)';
  end if;
  if (select count(*) from public.company_settings where tenant_id = 'cc000000-0000-4000-8000-0000000000cc') <> 1 then
    raise exception 'Company settings missing';
  end if;
end $$;

commit;
