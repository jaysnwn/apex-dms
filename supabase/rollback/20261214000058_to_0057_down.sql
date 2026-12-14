-- Rollback of 0058 (supply chain step 3: supplier bills and payments): back to 0057.
-- Refused while any supply bill or payment exists.
do $$
begin
  if exists (select 1 from public.supply_bills) or exists (select 1 from public.supply_payments) then
    raise exception 'Rollback refused: supplier bills or payments exist';
  end if;
end $$;

drop trigger shipment_costs_billed on public.shipment_costs;
drop function public.shipment_cost_billed_guard();
drop function public.cancel_supply_payment(uuid, text);
drop function public.apply_supply_payment(uuid, uuid, numeric);
drop function public.record_supply_payment(uuid, date, text, numeric, numeric, text, text, uuid, text, jsonb);
drop function public.cancel_supply_bill(uuid, text);
drop function public.save_supply_bill(uuid, text, uuid, uuid, uuid[], text, date, date, text, numeric, numeric, numeric, text);
drop function public.supply_allocate(uuid, uuid, numeric);
drop function public.require_supply_office();

drop view public.supply_payment_balances;
drop view public.supply_bill_balances;

alter table public.shipment_costs drop constraint shipment_costs_bill_fkey;
drop index public.shipment_costs_bill_idx;
alter table public.shipment_costs drop column supply_bill_id;

drop table public.supply_payment_allocations;
drop table public.supply_payments;
drop table public.supply_bills;
