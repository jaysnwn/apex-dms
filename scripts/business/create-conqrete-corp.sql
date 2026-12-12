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

-- Catalogue: CONQRETE's products copied from APEX TRADING CO.'s CONQRETE brand
-- (names, SKUs, categories, HSN, unit, MRP, GST). Selling price to distributors
-- starts at what Apex pays for each product (its purchase cost) and must be
-- checked by Jay before the first invoice. Purchase cost starts at 0.
insert into public.categories (name, brand_id, sort_order)
select c.name, 'cc100000-0000-4000-8000-000000000001', c.sort_order
  from public.categories c join public.brands b on b.id = c.brand_id
 where c.tenant_id = 'a9e70000-0000-4000-8000-000000000001' and b.code = 'CQ' and c.is_active;

insert into public.products (name, brand_id, sku, category_id, hsn_code, unit_code, purchase_cost, purchase_cost_mode,
                             retailer_price, retailer_price_mode, mrp, mrp_mode, gst_rate, default_warehouse_id)
select p.name, 'cc100000-0000-4000-8000-000000000001', p.sku,
       (select n.id from public.categories n where n.tenant_id = 'cc000000-0000-4000-8000-0000000000cc' and n.name = c.name limit 1),
       p.hsn_code, p.unit_code, 0, 'exclusive', p.purchase_cost, p.purchase_cost_mode, p.mrp, p.mrp_mode, p.gst_rate,
       'cc300000-0000-4000-8000-000000000001'
  from public.products p join public.brands b on b.id = p.brand_id
  left join public.categories c on c.id = p.category_id
 where p.tenant_id = 'a9e70000-0000-4000-8000-000000000001' and b.code = 'CQ' and p.is_active;

-- Owners: Super Admin of the new business, with access to its brand.
-- (Production: jay@conqrete.in, chosen by Jay 12 Dec 2026. On staging the owner was apex.admin@staging.dms.test.)
with owners(email) as (values ('jay@conqrete.in')),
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
