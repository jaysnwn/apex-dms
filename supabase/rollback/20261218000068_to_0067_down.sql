-- Rollback 0068 (a brand can stay out of the supply chain) -> 0067.
drop trigger supply_brand_guard on public.bom_lines;
drop trigger supply_brand_guard on public.rfqs;
drop trigger supply_brand_guard on public.stock_transfer_lines;
drop trigger supply_brand_guard on public.packing_jobs;
drop trigger supply_brand_guard on public.product_costing;
drop trigger supply_brand_guard on public.packaging_projects;
drop trigger supply_brand_guard on public.supply_order_lines;
drop function public.supply_brand_guard();
alter table public.brands drop column supply_chain;
