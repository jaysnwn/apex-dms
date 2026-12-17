-- =============================================================================
-- 0065  Purchases from our other businesses (Jay's brief: an invoice from
--       CONQRETE CORP to APEX TRADING CO. becomes Apex's purchase on its own)
--
-- When one business on this system invoices another one (the invoice's buyer
-- GSTIN is the other business's GSTIN), the buyer sees that invoice under
-- Purchases → From our businesses and turns it into a purchase order in one
-- step: same products (matched by SKU), same quantities, prices, discounts and
-- GST, the seller's invoice number as the supplier's bill. Goods are then
-- received as usual (Orders to receive → Receive), which adds the stock and
-- sets the cost.
--
-- Isolation: the only cross-business read is group_invoice_feed(), owned by
-- postgres and executable only by app_definer. It is handed the buyer's GSTIN
-- and business by the app_definer functions below, which read them inside the
-- buyer's own fence; it returns only invoices addressed to that GSTIN, never
-- the buyer's own, and never the seller's costs.
-- =============================================================================

alter table public.purchases add column source_invoice_id uuid;
alter table public.purchases add column source_invoice_no text;
comment on column public.purchases.source_invoice_id is
  'The invoice of another business on this system that this purchase was made from (Purchases → From our businesses).';
create unique index purchases_source_invoice_key on public.purchases (tenant_id, source_invoice_id)
  where source_invoice_id is not null and status <> 'cancelled';

-- -----------------------------------------------------------------------------
-- 1. The cross-business read (postgres-owned, app_definer only)
-- -----------------------------------------------------------------------------
create or replace function public.group_invoice_feed(p_buyer_tenant uuid, p_buyer_gstin text, p_invoice_id uuid default null)
returns table (
  invoice_id uuid, invoice_no text, invoice_date date, status text, credit_days integer,
  seller_tenant uuid, seller_name text, seller_gstin text, is_igst boolean,
  taxable_total numeric, grand_total numeric, lines jsonb
) language sql stable security definer set search_path = public as $$
  select i.id, i.invoice_no, i.invoice_date, i.status::text, i.credit_days,
         i.tenant_id, cs.legal_name, cs.gstin, i.is_igst,
         i.taxable_total, i.grand_total,
         (select jsonb_agg(jsonb_build_object(
                   'line_no', l.line_no, 'sku', l.sku, 'name', l.product_name, 'hsn', l.hsn_code,
                   'qty', l.qty, 'unit_price', l.unit_price, 'price_mode', l.price_mode,
                   'discount_pct', l.discount_pct, 'gst_rate', l.gst_rate,
                   'taxable_value', l.taxable_value, 'line_total', l.line_total) order by l.line_no)
            from public.invoice_lines l where l.invoice_id = i.id)
    from public.invoices i
    join public.company_settings cs on cs.tenant_id = i.tenant_id
   where length(trim(coalesce(p_buyer_gstin, ''))) = 15
     and i.tenant_id <> p_buyer_tenant
     and upper(trim(i.retailer_snapshot ->> 'gstin')) = upper(trim(p_buyer_gstin))
     and i.status in ('issued', 'cancelled')
     and not i.is_opening
     and i.invoice_date >= (now() at time zone 'Asia/Kolkata')::date - 400
     and (p_invoice_id is null or i.id = p_invoice_id)
$$;
revoke all on function public.group_invoice_feed(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.group_invoice_feed(uuid, text, uuid) to app_definer;

create or replace function public.platform_definer_allowlist()
returns setof text language sql immutable set search_path = public as $$
  select unnest(array[
    'current_tenant_id', 'is_platform_admin', 'my_tenants',            -- decide the tenant
    'is_tenant_member',
    'current_app_role', 'has_role', 'is_active_user',                  -- role in that tenant
    'handle_new_user', 'profile_sync_membership', 'guard_last_owner',  -- identity + membership
    'tenant_stamp', 'audit_row', 'audit_log_tenant_default',           -- stamp / audit every row
    'storage_object_tenant', 'storage_user_folder',                    -- storage paths
    'tenant_public_profile',                                           -- branded login page
    'member_tenant_count', 'find_user_id_by_email',                    -- not callable from the API
    'system_health', 'report_app_error',                               -- ops (0025)
    'rate_limit_hit',                                                  -- rate limits (0027)
    'group_invoice_feed',                                              -- 0065, not callable from the API
    'rls_auto_enable'                                                  -- Supabase-managed
  ])
$$;
revoke all on function public.platform_definer_allowlist() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. What the buyer's office sees
-- -----------------------------------------------------------------------------
create or replace function public.group_invoices()
returns table (
  invoice_id uuid, invoice_no text, invoice_date date, status text, credit_days integer,
  seller_name text, seller_gstin text, taxable_total numeric, grand_total numeric, lines jsonb,
  purchase_id uuid, purchase_no text, purchase_status text, supplier_id uuid
) language plpgsql stable security definer set search_path = public as $$
declare v_gstin text;
begin
  if not public.has_role('super_admin', 'manager', 'billing') then
    raise exception 'Only office staff can see bills from our other businesses' using errcode = '42501';
  end if;
  select gstin into v_gstin from public.company_settings limit 1;
  return query
    select f.invoice_id, f.invoice_no, f.invoice_date, f.status, f.credit_days,
           f.seller_name, f.seller_gstin, f.taxable_total, f.grand_total, f.lines,
           p.id, p.purchase_no, p.status::text,
           (select s.id from public.suppliers s where upper(trim(s.gstin)) = upper(trim(f.seller_gstin)) and s.is_active order by s.created_at limit 1)
      from public.group_invoice_feed(public.current_tenant_id(), v_gstin) f
      left join lateral (select pu.id, pu.purchase_no, pu.status from public.purchases pu
                          where pu.source_invoice_id = f.invoice_id
                          order by (pu.status = 'cancelled'), pu.created_at desc limit 1) p on true
     order by f.invoice_date desc, f.invoice_no desc;
end $$;
revoke all on function public.group_invoices() from public, anon;
grant execute on function public.group_invoices() to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Turn one into a purchase order
-- -----------------------------------------------------------------------------
create or replace function public.purchase_from_group_invoice(p_invoice_id uuid, p_supplier_id uuid, p_warehouse_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_gstin   text;
  v_inv     record;
  v_sup     public.suppliers%rowtype;
  v_l       jsonb;
  v_lines   jsonb := '[]'::jsonb;
  v_missing text;
  v_gst     text;
  v_id      uuid;
  v_p       public.purchases%rowtype;
begin
  if not public.has_role('super_admin', 'manager', 'billing') then
    raise exception 'Only office staff can create purchases' using errcode = '42501';
  end if;
  select gstin into v_gstin from public.company_settings limit 1;
  select * into v_inv from public.group_invoice_feed(public.current_tenant_id(), v_gstin, p_invoice_id);
  if not found then raise exception 'Invoice not found' using errcode = 'P0002'; end if;
  if v_inv.status <> 'issued' then
    raise exception 'Invoice % was cancelled by %', v_inv.invoice_no, v_inv.seller_name using errcode = 'P0001';
  end if;
  -- One at a time per invoice.
  perform pg_advisory_xact_lock(hashtextextended('group_invoice:' || p_invoice_id::text, 0));
  if exists (select 1 from public.purchases where source_invoice_id = p_invoice_id and status <> 'cancelled') then
    raise exception 'Invoice % is already a purchase', v_inv.invoice_no using errcode = 'P0001', hint = 'DONE';
  end if;

  select * into v_sup from public.suppliers where id = p_supplier_id and is_active;
  if not found then raise exception 'Choose the supplier (%)', v_inv.seller_name using errcode = 'P0001'; end if;
  if nullif(trim(v_sup.gstin), '') is not null and upper(trim(v_sup.gstin)) <> upper(trim(v_inv.seller_gstin)) then
    raise exception '% has GSTIN %, but the invoice is from GSTIN %', v_sup.name, v_sup.gstin, v_inv.seller_gstin using errcode = 'P0001';
  end if;

  -- Every line must be one of our products (same SKU) with the same GST rate.
  select string_agg(format('%s (%s)', x ->> 'name', x ->> 'sku'), ', ' order by (x ->> 'line_no')::int)
    into v_missing
    from jsonb_array_elements(v_inv.lines) x
   where not exists (select 1 from public.products p where upper(trim(p.sku)) = upper(trim(x ->> 'sku')) and p.is_active and p.item_type is null);
  if v_missing is not null then
    raise exception 'Add these products first, with the same SKU: %', v_missing using errcode = 'P0001', hint = 'SKU';
  end if;
  select string_agg(format('%s: %s%% on the invoice, %s%% here', p.name, trim_scale((x ->> 'gst_rate')::numeric), trim_scale(p.gst_rate)), '; ')
    into v_gst
    from jsonb_array_elements(v_inv.lines) x
    join public.products p on upper(trim(p.sku)) = upper(trim(x ->> 'sku')) and p.is_active and p.item_type is null
   where p.gst_rate <> (x ->> 'gst_rate')::numeric;
  if v_gst is not null then
    raise exception 'GST rates differ — %', v_gst using errcode = 'P0001', hint = 'GST';
  end if;

  for v_l in select * from jsonb_array_elements(v_inv.lines) order by (value ->> 'line_no')::int loop
    v_lines := v_lines || jsonb_build_object(
      'product_id', (select p.id from public.products p where upper(trim(p.sku)) = upper(trim(v_l ->> 'sku')) and p.is_active and p.item_type is null order by p.created_at limit 1),
      'qty', v_l -> 'qty', 'unit_cost', v_l -> 'unit_price', 'cost_mode', v_l ->> 'price_mode', 'discount_pct', v_l -> 'discount_pct');
  end loop;

  v_id := public.save_purchase(null, p_supplier_id, p_warehouse_id, v_inv.invoice_date, null, v_inv.credit_days, 0,
                               'From ' || v_inv.seller_name || ' invoice ' || v_inv.invoice_no, v_lines);
  update public.purchases
     set source_invoice_id = p_invoice_id, source_invoice_no = v_inv.invoice_no,
         supplier_bill_no = v_inv.invoice_no, supplier_bill_date = v_inv.invoice_date
   where id = v_id
   returning * into v_p;
  if v_p.grand_total <> v_inv.grand_total then
    raise exception 'The purchase comes to %, the invoice to %. Check the products'' GST and prices.', v_p.grand_total, v_inv.grand_total
      using errcode = 'P0001', hint = 'TOTAL';
  end if;
  return v_id;
end $$;
revoke all on function public.purchase_from_group_invoice(uuid, uuid, uuid) from public, anon;
grant execute on function public.purchase_from_group_invoice(uuid, uuid, uuid) to authenticated;

grant create on schema public to app_definer;
alter function public.group_invoices() owner to app_definer;
alter function public.purchase_from_group_invoice(uuid, uuid, uuid) owner to app_definer;
revoke create on schema public from app_definer;

-- -----------------------------------------------------------------------------
-- Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from public.purchases where source_invoice_id is not null) then
    raise exception '0065 check failed: existing purchases must be untouched';
  end if;
  if (select count(*) from public.platform_definer_allowlist()) <> 23 then
    raise exception '0065 check failed: the allowlist must keep its 22 entries and add one';
  end if;
  if has_function_privilege('authenticated', 'public.group_invoice_feed(uuid, text, uuid)', 'execute') then
    raise exception '0065 check failed: the cross-business read must not be callable from the API';
  end if;
end $$;
