-- =============================================================================
-- Supply chain, step 3: supplier bills and payments in foreign currency (0058)
--
-- Planned in the supply chain analysis (12 Dec 2026); asked by Jay 14 Dec
-- ("start building"). Only for a business with the supply chain switched on;
-- Apex's purchases, supplier payments and payables are not touched.
--
--   1. supply_bills: what a supplier asks to be paid, in INR / RMB / USD.
--      goods   = the China supplier's invoice against a purchase order (same
--                currency as the PO; all bills of a PO together never more
--                than the PO);
--      service = forwarder / CHA / transporter bill for cost lines of a
--                shipment (the lines are marked billed, take the bill's rate
--                and become actual, so landed cost follows the bill);
--      other   = anything else.
--      The rupee value of a bill is amount x the rate on the bill date
--      (booking rate). GST charged on a rupee bill (CHA, transporter) is kept
--      apart as input credit, so it is not a cost, but it is paid to the
--      supplier: what is left to pay is amount + GST.
--   2. supply_payments: money paid to a supplier in the bill currency, with the
--      rupees actually debited (so the real rate of that payment is known).
--      A payment can settle several bills; what is left over is an advance,
--      against a purchase order or on account. A new goods bill on a PO takes
--      that PO's advances, oldest first.
--   3. supply_payment_allocations: payment -> bill, in the bill currency, with
--      the rupees at the bill's rate and at the payment's rate; the difference
--      is the exchange gain (negative) or loss (positive).
--
-- Stock cost stays at the PO's frozen rate (step 1/2); exchange difference is
-- reported, not pushed into stock. Payments are made by a Super Admin or
-- Manager; only they see bills and payments (not Warehouse, not Billing).
--
-- Rollback: supabase/rollback/20261214000058_to_0057_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1–3. Tables
-- -----------------------------------------------------------------------------
create table public.supply_bills (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id),
  bill_no           text not null,
  supplier_id       uuid not null,
  kind              text not null check (kind in ('goods', 'service', 'other')),
  order_id          uuid,
  shipment_id       uuid,
  supplier_bill_no  text,
  bill_date         date not null,
  due_date          date not null,
  currency          char(3) not null check (currency in ('INR', 'CNY', 'USD')),
  exchange_rate     numeric(14,6) not null check (exchange_rate > 0),
  amount_fc         numeric(16,2) not null check (amount_fc > 0),
  amount_inr        numeric(16,2) not null check (amount_inr > 0),
  gst_inr           numeric(14,2) not null default 0 check (gst_inr >= 0),
  status            text not null default 'open' check (status in ('open', 'cancelled')),
  notes             text,
  cancelled_by      uuid,
  cancelled_at      timestamptz,
  cancel_reason     text,
  created_by        uuid default auth.uid(),
  created_at        timestamptz not null default now(),
  unique (tenant_id, bill_no),
  unique (tenant_id, id),
  foreign key (tenant_id, supplier_id) references public.suppliers (tenant_id, id),
  foreign key (tenant_id, order_id) references public.supply_orders (tenant_id, id),
  foreign key (tenant_id, shipment_id) references public.shipments (tenant_id, id),
  check (currency <> 'INR' or exchange_rate = 1),
  check (kind <> 'goods' or order_id is not null),
  check (kind <> 'service' or shipment_id is not null),
  check (due_date >= bill_date),
  check (currency = 'INR' or gst_inr = 0)
);
create index supply_bills_supplier_idx on public.supply_bills (supplier_id, bill_date);
create index supply_bills_order_idx on public.supply_bills (order_id) where order_id is not null;
create index supply_bills_shipment_idx on public.supply_bills (shipment_id) where shipment_id is not null;
comment on table public.supply_bills is 'Supplier bills of the supply chain, in the bill currency; rupees at the bill-date rate.';
comment on column public.supply_bills.gst_inr is 'GST charged on a rupee bill (input credit, not a cost). Not part of amount_fc / amount_inr; paid to the supplier with the bill.';

create table public.supply_payments (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id),
  payment_no     text not null,
  supplier_id    uuid not null,
  order_id       uuid,
  payment_date   date not null,
  currency       char(3) not null check (currency in ('INR', 'CNY', 'USD')),
  amount_fc      numeric(16,2) not null check (amount_fc > 0),
  amount_inr     numeric(16,2) not null check (amount_inr > 0),
  exchange_rate  numeric(14,6) not null check (exchange_rate > 0),
  method         text not null check (method in ('tt', 'bank_transfer', 'upi', 'cheque', 'cash')),
  reference_no   text,
  status         text not null default 'paid' check (status in ('paid', 'cancelled')),
  notes          text,
  cancelled_by   uuid,
  cancelled_at   timestamptz,
  cancel_reason  text,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  unique (tenant_id, payment_no),
  unique (tenant_id, id),
  foreign key (tenant_id, supplier_id) references public.suppliers (tenant_id, id),
  foreign key (tenant_id, order_id) references public.supply_orders (tenant_id, id),
  check (currency <> 'INR' or (exchange_rate = 1 and amount_inr = amount_fc))
);
create index supply_payments_supplier_idx on public.supply_payments (supplier_id, payment_date);
create index supply_payments_order_idx on public.supply_payments (order_id) where order_id is not null;
comment on column public.supply_payments.amount_inr is 'Rupees actually debited; exchange_rate = amount_inr / amount_fc.';

create table public.supply_payment_allocations (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id),
  payment_id      uuid not null,
  bill_id         uuid not null,
  amount_fc       numeric(16,2) not null check (amount_fc > 0),
  inr_at_bill     numeric(16,2) not null,
  inr_at_payment  numeric(16,2) not null,
  fx_diff         numeric(16,2) generated always as (inr_at_payment - inr_at_bill) stored,
  created_by      uuid default auth.uid(),
  created_at      timestamptz not null default now(),
  unique (tenant_id, id),
  unique (payment_id, bill_id),
  foreign key (tenant_id, payment_id) references public.supply_payments (tenant_id, id) on delete cascade,
  foreign key (tenant_id, bill_id) references public.supply_bills (tenant_id, id)
);
create index supply_payment_allocations_bill_idx on public.supply_payment_allocations (bill_id);
comment on column public.supply_payment_allocations.fx_diff is 'Exchange loss (positive) or gain (negative) on this settlement.';

-- Shipment cost lines billed by a service bill.
alter table public.shipment_costs add column supply_bill_id uuid;
alter table public.shipment_costs
  add constraint shipment_costs_bill_fkey foreign key (tenant_id, supply_bill_id) references public.supply_bills (tenant_id, id);
create index shipment_costs_bill_idx on public.shipment_costs (supply_bill_id) where supply_bill_id is not null;

-- -----------------------------------------------------------------------------
-- Tenant stamping, audit, row-level security (office only)
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['supply_bills', 'supply_payments', 'supply_payment_allocations'] loop
    execute format('create trigger aa_tenant_stamp before insert or update of tenant_id on public.%I
                      for each row execute function public.tenant_stamp()', t);
    execute format('create trigger %I after insert or delete or update on public.%I
                      for each row execute function public.audit_row()', t || '_audit', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy definer_tenant_fence on public.%I for all to app_definer
                      using (tenant_id = (select public.current_tenant_id()))
                      with check (tenant_id = (select public.current_tenant_id()))', t);
    execute format('create policy %I on public.%I for select to authenticated
                      using (tenant_id = (select public.current_tenant_id())
                             and (select public.has_role(''super_admin'', ''manager'')))', t || '_select', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to app_definer', t);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Balances (security_invoker: office only, like the tables)
-- -----------------------------------------------------------------------------
create view public.supply_bill_balances with (security_invoker = true) as
select b.id as bill_id, b.bill_no, b.supplier_id, b.kind, b.order_id, b.shipment_id, b.supplier_bill_no,
       b.bill_date, b.due_date, b.currency, b.exchange_rate, b.amount_fc, b.amount_inr, b.gst_inr, b.status,
       coalesce(a.paid_fc, 0) as paid_fc,
       case when b.status = 'cancelled' then 0 else b.amount_fc + b.gst_inr - coalesce(a.paid_fc, 0) end as balance_fc,
       case when b.status = 'cancelled' then 0
            else round((b.amount_fc + b.gst_inr - coalesce(a.paid_fc, 0)) * b.exchange_rate, 2) end as balance_inr,
       coalesce(a.fx_diff, 0) as fx_diff,
       case when b.status = 'cancelled' then 'cancelled'
            when coalesce(a.paid_fc, 0) >= b.amount_fc + b.gst_inr then 'paid'
            when coalesce(a.paid_fc, 0) > 0 then 'part_paid'
            else 'unpaid' end as pay_status
  from public.supply_bills b
  left join (select spa.bill_id, sum(spa.amount_fc) as paid_fc, sum(spa.fx_diff) as fx_diff
               from public.supply_payment_allocations spa
               join public.supply_payments p on p.id = spa.payment_id and p.status = 'paid'
              group by spa.bill_id) a on a.bill_id = b.id;

create view public.supply_payment_balances with (security_invoker = true) as
select p.id as payment_id, p.payment_no, p.supplier_id, p.order_id, p.payment_date, p.currency, p.amount_fc,
       p.amount_inr, p.exchange_rate, p.method, p.reference_no, p.status,
       coalesce(a.allocated_fc, 0) as allocated_fc,
       case when p.status = 'cancelled' then 0 else p.amount_fc - coalesce(a.allocated_fc, 0) end as unallocated_fc,
       coalesce(a.fx_diff, 0) as fx_diff
  from public.supply_payments p
  left join (select payment_id, sum(amount_fc) as allocated_fc, sum(fx_diff) as fx_diff
               from public.supply_payment_allocations group by payment_id) a on a.payment_id = p.id;

revoke all on public.supply_bill_balances, public.supply_payment_balances from public, anon, authenticated;
grant select on public.supply_bill_balances, public.supply_payment_balances to authenticated;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create or replace function public.require_supply_office()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_supply_chain();
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Super Admin or Manager can handle supplier bills and payments' using errcode = '42501';
  end if;
end $$;
revoke all on function public.require_supply_office() from public, anon, authenticated;

-- Settle part of a bill from a payment (same supplier and currency; within the
-- bill's balance and the payment's unallocated amount).
create or replace function public.supply_allocate(p_payment_id uuid, p_bill_id uuid, p_amount numeric)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_p     public.supply_payments%rowtype;
  v_b     public.supply_bills%rowtype;
  v_amt   numeric := round(p_amount, 2);
  v_bal   numeric;
  v_free  numeric;
begin
  select * into v_p from public.supply_payments where id = p_payment_id for update;
  if not found or v_p.status <> 'paid' then raise exception 'Payment not found' using errcode = 'P0002'; end if;
  select * into v_b from public.supply_bills where id = p_bill_id for update;
  if not found or v_b.status <> 'open' then raise exception 'Choose an open bill' using errcode = 'P0001'; end if;
  if v_b.supplier_id <> v_p.supplier_id then raise exception 'The bill is of another supplier' using errcode = 'P0001'; end if;
  if v_b.currency <> v_p.currency then
    raise exception 'The bill is in % and the payment in %', v_b.currency, v_p.currency using errcode = 'P0001', hint = 'CURRENCY';
  end if;
  if v_amt <= 0 then raise exception 'Enter an amount above zero' using errcode = 'P0001'; end if;
  select amount_fc + gst_inr - coalesce((select sum(a.amount_fc) from public.supply_payment_allocations a
                                 join public.supply_payments p on p.id = a.payment_id and p.status = 'paid'
                                where a.bill_id = p_bill_id), 0)
    into v_bal from public.supply_bills where id = p_bill_id;
  select v_p.amount_fc - coalesce((select sum(amount_fc) from public.supply_payment_allocations where payment_id = p_payment_id), 0)
    into v_free;
  if v_amt > v_bal then
    raise exception '% has only % % left to pay', v_b.bill_no, trim_scale(v_bal), v_b.currency using errcode = 'P0001', hint = 'OVER_BILL';
  end if;
  if v_amt > v_free then
    raise exception '% has only % % not yet used', v_p.payment_no, trim_scale(v_free), v_p.currency using errcode = 'P0001', hint = 'OVER_PAYMENT';
  end if;
  insert into public.supply_payment_allocations (payment_id, bill_id, amount_fc, inr_at_bill, inr_at_payment)
  values (p_payment_id, p_bill_id, v_amt, round(v_amt * v_b.exchange_rate, 2), round(v_amt * v_p.exchange_rate, 2))
  on conflict (payment_id, bill_id) do update
     set amount_fc = supply_payment_allocations.amount_fc + excluded.amount_fc,
         inr_at_bill = supply_payment_allocations.inr_at_bill + excluded.inr_at_bill,
         inr_at_payment = supply_payment_allocations.inr_at_payment + excluded.inr_at_payment;
end $$;
revoke all on function public.supply_allocate(uuid, uuid, numeric) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Bills
-- -----------------------------------------------------------------------------
-- p_cost_ids: for a service bill, the shipment's cost lines it covers (same
-- vendor or none, same currency, not billed yet); amount = their total.
create or replace function public.save_supply_bill(
  p_supplier_id uuid, p_kind text, p_order_id uuid, p_shipment_id uuid, p_cost_ids uuid[],
  p_supplier_bill_no text, p_bill_date date, p_due_date date, p_currency text, p_exchange_rate numeric,
  p_amount numeric, p_gst_inr numeric, p_notes text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id      uuid;
  v_today   date := (now() at time zone 'Asia/Kolkata')::date;
  v_date    date := coalesce(p_bill_date, (now() at time zone 'Asia/Kolkata')::date);
  v_rate    numeric;
  v_amt     numeric := round(p_amount, 2);
  v_o       public.supply_orders%rowtype;
  v_s       public.shipments%rowtype;
  v_billed  numeric;
  v_n       integer;
  v_sum     numeric;
  v_adv     record;
  v_left    numeric;
  v_take    numeric;
  v_due     date;
begin
  perform public.require_supply_office();
  if p_kind not in ('goods', 'service', 'other') then raise exception 'Choose what the bill is for' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.suppliers where id = p_supplier_id) then
    raise exception 'Choose the supplier' using errcode = 'P0001';
  end if;
  if p_currency not in ('INR', 'CNY', 'USD') then raise exception 'Choose the currency' using errcode = 'P0001'; end if;
  if v_date > v_today then raise exception 'The bill date cannot be in the future' using errcode = 'P0001'; end if;
  v_rate := case when p_currency = 'INR' then 1 else round(p_exchange_rate, 6) end;
  if v_rate is null or v_rate <= 0 then raise exception 'Enter the exchange rate of the bill date' using errcode = 'P0001'; end if;
  if coalesce(p_gst_inr, 0) < 0 then raise exception 'GST cannot be negative' using errcode = 'P0001'; end if;
  if coalesce(p_gst_inr, 0) > 0 and p_currency <> 'INR' then
    raise exception 'GST goes only on a rupee bill (a foreign bill''s GST is paid on reverse charge, not to the supplier)' using errcode = 'P0001';
  end if;

  if p_kind = 'goods' then
    select * into v_o from public.supply_orders where id = p_order_id;
    if not found then raise exception 'Choose the purchase order' using errcode = 'P0001'; end if;
    if v_o.supplier_id <> p_supplier_id then raise exception 'The purchase order is of another supplier' using errcode = 'P0001'; end if;
    if v_o.status in ('draft', 'pending_approval', 'cancelled') then
      raise exception 'Bills can be entered only for an approved purchase order' using errcode = 'P0001';
    end if;
    if v_o.currency <> p_currency then
      raise exception 'The purchase order is in %: bill it in the same currency', v_o.currency using errcode = 'P0001', hint = 'CURRENCY';
    end if;
    select coalesce(sum(amount_fc), 0) into v_billed from public.supply_bills
     where order_id = p_order_id and kind = 'goods' and status = 'open';
    if v_billed + v_amt > v_o.total_fc then
      raise exception 'The purchase order is worth % %; % is already billed', trim_scale(v_o.total_fc), v_o.currency, trim_scale(v_billed)
        using errcode = 'P0001', hint = 'OVER_ORDER';
    end if;
  elsif p_kind = 'service' then
    select * into v_s from public.shipments where id = p_shipment_id;
    if not found or v_s.status = 'cancelled' then raise exception 'Choose the shipment' using errcode = 'P0001'; end if;
    if p_cost_ids is null or cardinality(p_cost_ids) = 0 then
      raise exception 'Choose the shipment costs this bill is for' using errcode = 'P0001';
    end if;
    select count(*), sum(amount_fc) into v_n, v_sum from public.shipment_costs
     where id = any (p_cost_ids) and shipment_id = p_shipment_id;
    if v_n <> cardinality(p_cost_ids) then raise exception 'A cost does not belong to this shipment' using errcode = 'P0001'; end if;
    if exists (select 1 from public.shipment_costs where id = any (p_cost_ids) and supply_bill_id is not null) then
      raise exception 'A cost is already on another bill' using errcode = 'P0001', hint = 'BILLED';
    end if;
    if exists (select 1 from public.shipment_costs where id = any (p_cost_ids) and currency <> p_currency) then
      raise exception 'All costs on one bill must be in the bill currency' using errcode = 'P0001', hint = 'CURRENCY';
    end if;
    if exists (select 1 from public.shipment_costs where id = any (p_cost_ids)
                and vendor_id is not null and vendor_id <> p_supplier_id) then
      raise exception 'A cost was billed by another supplier' using errcode = 'P0001';
    end if;
    if v_s.costs_final and exists (select 1 from public.shipment_costs where id = any (p_cost_ids)
                                    and coalesce(exchange_rate, 1) <> v_rate) then
      raise exception 'The shipment costs are final at another rate: a Super Admin can reopen them' using errcode = 'P0001', hint = 'FINAL';
    end if;
    v_amt := round(v_sum, 2);
  elsif p_kind = 'other' and p_order_id is not null then
    raise exception 'A bill for a purchase order is a goods bill' using errcode = 'P0001';
  end if;
  if v_amt is null or v_amt <= 0 then raise exception 'Enter the bill amount' using errcode = 'P0001'; end if;

  v_due := coalesce(p_due_date, v_date + (select credit_days from public.suppliers where id = p_supplier_id));
  if v_due < v_date then raise exception 'The due date cannot be before the bill date' using errcode = 'P0001'; end if;

  insert into public.supply_bills (bill_no, supplier_id, kind, order_id, shipment_id, supplier_bill_no, bill_date, due_date,
                                   currency, exchange_rate, amount_fc, amount_inr, gst_inr, notes)
  values (public.next_document_number('SBL', v_date), p_supplier_id, p_kind,
          case when p_kind = 'goods' then p_order_id end, case when p_kind = 'service' then p_shipment_id end,
          nullif(trim(p_supplier_bill_no), ''), v_date, v_due, p_currency, v_rate, v_amt, round(v_amt * v_rate, 2),
          round(coalesce(p_gst_inr, 0), 2), nullif(trim(p_notes), ''))
  returning id into v_id;

  if p_kind = 'service' then
    -- The bill confirms the costs: actual, at the bill's rate, billed by this supplier.
    update public.shipment_costs
       set supply_bill_id = v_id, is_estimate = false, vendor_id = p_supplier_id,
           bill_no = coalesce(bill_no, nullif(trim(p_supplier_bill_no), '')), bill_date = coalesce(bill_date, v_date),
           exchange_rate = case when currency = 'INR' then null else v_rate end,
           amount_inr = case when currency = 'INR' then amount_fc else round(amount_fc * v_rate, 2) end
     where id = any (p_cost_ids);
    perform public.recost_shipment(p_shipment_id);
  end if;

  if p_kind = 'goods' then
    -- Advances already paid on this purchase order settle the new bill, oldest first.
    v_left := v_amt;
    for v_adv in
      select pb.payment_id, pb.unallocated_fc from public.supply_payment_balances pb
       where pb.order_id = p_order_id and pb.status = 'paid' and pb.currency = p_currency and pb.unallocated_fc > 0
       order by pb.payment_date, pb.payment_no
    loop
      exit when v_left <= 0;
      v_take := least(v_left, v_adv.unallocated_fc);
      perform public.supply_allocate(v_adv.payment_id, v_id, v_take);
      v_left := v_left - v_take;
    end loop;
  end if;
  return v_id;
end $$;
revoke all on function public.save_supply_bill(uuid, text, uuid, uuid, uuid[], text, date, date, text, numeric, numeric, numeric, text) from public, anon;
grant execute on function public.save_supply_bill(uuid, text, uuid, uuid, uuid[], text, date, date, text, numeric, numeric, numeric, text) to authenticated;

create or replace function public.cancel_supply_bill(p_bill_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_b public.supply_bills%rowtype;
begin
  perform public.require_supply_office();
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter a reason' using errcode = 'P0001'; end if;
  select * into v_b from public.supply_bills where id = p_bill_id for update;
  if not found then raise exception 'Bill not found' using errcode = 'P0002'; end if;
  if v_b.status = 'cancelled' then raise exception 'Already cancelled' using errcode = 'P0001'; end if;
  if exists (select 1 from public.supply_payment_allocations a join public.supply_payments p on p.id = a.payment_id
              where a.bill_id = p_bill_id and p.status = 'paid') then
    raise exception 'Payments settle this bill: take them off first' using errcode = 'P0001', hint = 'PAID';
  end if;
  delete from public.supply_payment_allocations where bill_id = p_bill_id;
  update public.supply_bills set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = trim(p_reason)
   where id = p_bill_id;
  update public.shipment_costs set supply_bill_id = null where supply_bill_id = p_bill_id;
end $$;
revoke all on function public.cancel_supply_bill(uuid, text) from public, anon;
grant execute on function public.cancel_supply_bill(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Payments
-- -----------------------------------------------------------------------------
-- p_amount_inr: rupees actually debited (for INR = the amount).
-- p_allocations: [{bill_id, amount}] in the payment currency; the rest stays as
-- an advance (against p_order_id if given, else on account).
create or replace function public.record_supply_payment(
  p_supplier_id uuid, p_payment_date date, p_currency text, p_amount numeric, p_amount_inr numeric,
  p_method text, p_reference text, p_order_id uuid, p_notes text, p_allocations jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id    uuid;
  v_date  date := coalesce(p_payment_date, (now() at time zone 'Asia/Kolkata')::date);
  v_amt   numeric := round(p_amount, 2);
  v_inr   numeric;
  v_o     public.supply_orders%rowtype;
  v_a     jsonb;
  v_sum   numeric := 0;
begin
  perform public.require_supply_office();
  if not exists (select 1 from public.suppliers where id = p_supplier_id) then
    raise exception 'Choose the supplier' using errcode = 'P0001';
  end if;
  if p_currency not in ('INR', 'CNY', 'USD') then raise exception 'Choose the currency' using errcode = 'P0001'; end if;
  if p_method not in ('tt', 'bank_transfer', 'upi', 'cheque', 'cash') then raise exception 'Choose how it was paid' using errcode = 'P0001'; end if;
  if v_date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The payment date cannot be in the future' using errcode = 'P0001'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'Enter the amount paid' using errcode = 'P0001'; end if;
  v_inr := case when p_currency = 'INR' then v_amt else round(p_amount_inr, 2) end;
  if v_inr is null or v_inr <= 0 then raise exception 'Enter the rupees debited from the bank' using errcode = 'P0001'; end if;
  if p_order_id is not null then
    select * into v_o from public.supply_orders where id = p_order_id;
    if not found or v_o.supplier_id <> p_supplier_id then raise exception 'Choose a purchase order of this supplier' using errcode = 'P0001'; end if;
    if v_o.status in ('draft', 'pending_approval', 'cancelled') then
      raise exception 'Advances can be paid only on an approved purchase order' using errcode = 'P0001';
    end if;
    if v_o.currency <> p_currency then
      raise exception 'The purchase order is in %: pay it in the same currency', v_o.currency using errcode = 'P0001', hint = 'CURRENCY';
    end if;
  end if;
  if p_allocations is not null and jsonb_typeof(p_allocations) <> 'array' then
    raise exception 'Choose the bills it pays' using errcode = 'P0001';
  end if;
  for v_a in select * from jsonb_array_elements(coalesce(p_allocations, '[]'::jsonb)) loop
    v_sum := v_sum + round(coalesce((v_a ->> 'amount')::numeric, 0), 2);
  end loop;
  if v_sum > v_amt then raise exception 'The bills chosen add up to more than the payment' using errcode = 'P0001'; end if;

  insert into public.supply_payments (payment_no, supplier_id, order_id, payment_date, currency, amount_fc, amount_inr,
                                      exchange_rate, method, reference_no, notes)
  values (public.next_document_number('SPY', v_date), p_supplier_id, p_order_id, v_date, p_currency, v_amt, v_inr,
          case when p_currency = 'INR' then 1 else round(v_inr / v_amt, 6) end, p_method,
          nullif(trim(p_reference), ''), nullif(trim(p_notes), ''))
  returning id into v_id;

  for v_a in select * from jsonb_array_elements(coalesce(p_allocations, '[]'::jsonb)) loop
    continue when coalesce((v_a ->> 'amount')::numeric, 0) = 0;
    perform public.supply_allocate(v_id, (v_a ->> 'bill_id')::uuid, (v_a ->> 'amount')::numeric);
  end loop;
  return v_id;
end $$;
revoke all on function public.record_supply_payment(uuid, date, text, numeric, numeric, text, text, uuid, text, jsonb) from public, anon;
grant execute on function public.record_supply_payment(uuid, date, text, numeric, numeric, text, text, uuid, text, jsonb) to authenticated;

-- Use what is left of a payment (an advance) for a bill.
create or replace function public.apply_supply_payment(p_payment_id uuid, p_bill_id uuid, p_amount numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_supply_office();
  perform public.supply_allocate(p_payment_id, p_bill_id, p_amount);
end $$;
revoke all on function public.apply_supply_payment(uuid, uuid, numeric) from public, anon;
grant execute on function public.apply_supply_payment(uuid, uuid, numeric) to authenticated;

create or replace function public.cancel_supply_payment(p_payment_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_p public.supply_payments%rowtype;
begin
  perform public.require_supply_office();
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter a reason' using errcode = 'P0001'; end if;
  select * into v_p from public.supply_payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found' using errcode = 'P0002'; end if;
  if v_p.status = 'cancelled' then raise exception 'Already cancelled' using errcode = 'P0001'; end if;
  delete from public.supply_payment_allocations where payment_id = p_payment_id;
  update public.supply_payments set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = trim(p_reason)
   where id = p_payment_id;
end $$;
revoke all on function public.cancel_supply_payment(uuid, text) from public, anon;
grant execute on function public.cancel_supply_payment(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- A billed shipment cost cannot be changed or removed (cancel the bill first).
-- -----------------------------------------------------------------------------
create or replace function public.shipment_cost_billed_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.supply_bill_id is not null then
      raise exception 'This cost is on bill %: cancel the bill first', (select bill_no from public.supply_bills where id = old.supply_bill_id)
        using errcode = 'P0001', hint = 'BILLED';
    end if;
    return old;
  end if;
  if old.supply_bill_id is not null and new.supply_bill_id is not distinct from old.supply_bill_id
     and (new.amount_fc, new.currency, new.exchange_rate, new.cost_type, new.basis, new.vendor_id)
         is distinct from (old.amount_fc, old.currency, old.exchange_rate, old.cost_type, old.basis, old.vendor_id) then
    raise exception 'This cost is on bill %: cancel the bill to change it', (select bill_no from public.supply_bills where id = old.supply_bill_id)
      using errcode = 'P0001', hint = 'BILLED';
  end if;
  return new;
end $$;
create trigger shipment_costs_billed before update or delete on public.shipment_costs
  for each row execute function public.shipment_cost_billed_guard();

-- -----------------------------------------------------------------------------
-- Owners: every owner-rights function sits inside the fence
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.require_supply_office() owner to app_definer;
alter function public.supply_allocate(uuid, uuid, numeric) owner to app_definer;
alter function public.save_supply_bill(uuid, text, uuid, uuid, uuid[], text, date, date, text, numeric, numeric, numeric, text) owner to app_definer;
alter function public.cancel_supply_bill(uuid, text) owner to app_definer;
alter function public.record_supply_payment(uuid, date, text, numeric, numeric, text, text, uuid, text, jsonb) owner to app_definer;
alter function public.apply_supply_payment(uuid, uuid, numeric) owner to app_definer;
alter function public.cancel_supply_payment(uuid, text) owner to app_definer;
alter function public.shipment_cost_billed_guard() owner to app_definer;
revoke create on schema public from app_definer;

-- -----------------------------------------------------------------------------
-- Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0058 check failed: owner-rights function outside the fence';
  end if;
  if exists (select 1 from public.shipment_costs where supply_bill_id is not null) then
    raise exception '0058 check failed: existing shipment costs must be unbilled';
  end if;
end $$;
