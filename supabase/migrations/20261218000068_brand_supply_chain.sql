-- =============================================================================
-- 0068  A brand can stay out of the supply chain
--
-- Jay, 18 Dec 2026: CONQRETE CORP's BLUEI has no packing, packaging or
-- warehouse costing: "I just want purchase price, sale price." With the
-- supply chain switched on for the business, a brand with supply_chain = false
-- is bought through Purchases and priced by hand on the product (Purchase
-- price, Sale price). It never appears in, and cannot be put into, purchase
-- orders to suppliers abroad, packaging projects, bills of materials, the
-- planning sheet, packing, transfers between warehouses or quotations.
--
-- Default true: every brand keeps today's behaviour (Apex has the supply chain
-- off for the whole business, so nothing changes there).
-- =============================================================================

alter table public.brands add column supply_chain boolean not null default true;
comment on column public.brands.supply_chain is
  'false: this brand is bought through Purchases and priced by hand; it stays out of the supply chain (orders abroad, packaging, BOM, costing, packing, transfers, quotations).';

-- Refuses a supply chain record for a product of such a brand. Not owner-rights:
-- it runs as whoever writes the row, inside that business's own fence.
create or replace function public.supply_brand_guard()
returns trigger language plpgsql set search_path = public as $$
declare v_name text;
begin
  select b.name into v_name from public.products p join public.brands b on b.id = p.brand_id
   where p.id in ((to_jsonb(new) ->> 'product_id')::uuid, (to_jsonb(new) ->> 'component_id')::uuid)
     and not b.supply_chain
   limit 1;
  if v_name is not null then
    raise exception '% is not in the supply chain: buy it through Purchases and set its prices on the product', v_name
      using errcode = 'P0001', hint = 'NOT_SUPPLY_BRAND';
  end if;
  return new;
end $$;
revoke all on function public.supply_brand_guard() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['supply_order_lines', 'packaging_projects', 'product_costing', 'packing_jobs',
                           'stock_transfer_lines', 'rfqs'] loop
    execute format('create trigger supply_brand_guard before insert or update of product_id on public.%I
                      for each row execute function public.supply_brand_guard()', t);
  end loop;
end $$;
create trigger supply_brand_guard before insert or update of product_id, component_id on public.bom_lines
  for each row execute function public.supply_brand_guard();

do $$
begin
  if exists (select 1 from public.brands where not supply_chain) then
    raise exception '0068 check failed: every existing brand keeps the supply chain';
  end if;
end $$;
