-- =============================================================================
-- Collection incentive by money collected; incentive with the same month's
-- salary (0071). Runs after y1 (its employees, salaries and November payroll).
--
-- From September 2026 Apex pays collection by amount collected:
-- ₹400 → ₹100, ₹1,000 → ₹300. The salesman (00…05) has, counted for him:
--   Sep: ₹500 received and verified          → ₹100, ₹500 short of ₹300
--   Oct: ₹11,440 verified + ₹7,080 not yet   → only the verified count → ₹300
-- September payroll then carries his September incentive, approval fixes it in
-- Routes → Incentives, reopening removes it, paying pays it.
-- =============================================================================
\set ON_ERROR_STOP 1
create temp table y2 (k text primary key, val uuid);
grant all on y2 to authenticated;
insert into y2 select 'sm', id from public.hr_employees where full_name = 'Test Salesman';

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare j jsonb; v_sep numeric; v_oct numeric;
begin
  -- the slabs must fit the rule
  begin
    insert into public.incentive_schemes (effective_from, sales_target, sales_amount, billed_target, billed_amount, smart_target,
      smart_min_purchase, smart_pay_days, smart_amount, collection_slabs, collection_basis)
    values ('2026-09-01', 300000, 2000, 60, 2000, 30, 5000, 21, 2000, '[{"min_pct":75,"amount":2000}]', 'collected');
    raise exception 'NOT REFUSED';
  exception when check_violation then null; end;
  insert into public.incentive_schemes (effective_from, sales_target, sales_amount, billed_target, billed_amount, smart_target,
    smart_min_purchase, smart_pay_days, smart_amount, collection_slabs, collection_basis, notes)
  values ('2026-09-01', 300000, 2000, 60, 2000, 30, 5000, 21, 2000,
          '[{"min_amount":400,"amount":100},{"min_amount":1000,"amount":300}]', 'collected', 'y2 test');

  -- what the rule counts: received, verified, counted for him, in the month
  select coalesce(sum(amount), 0) into v_sep from public.payments
   where collected_by = '00000000-0000-0000-0000-000000000005' and status = 'received' and verified_at is not null
     and payment_date between '2026-09-01' and '2026-09-30';
  select coalesce(sum(amount), 0) into v_oct from public.payments
   where collected_by = '00000000-0000-0000-0000-000000000005' and status = 'received' and verified_at is not null
     and payment_date between '2026-10-01' and '2026-10-31';
  assert v_sep = 500 and v_oct = 11440, format('fixture payments changed: Sep %s, Oct %s', v_sep, v_oct);

  j := public.salesman_incentive('00000000-0000-0000-0000-000000000005', '2026-09-01');
  assert j->>'collection_basis' = 'collected', 'September uses the new rule';
  assert (j->>'collected')::numeric = 500 and (j->>'collection_earned')::numeric = 100, 'Sep: ₹500 collected → ₹100';
  assert (j->'next_slab'->>'min_amount')::numeric = 1000 and (j->>'next_slab_gap')::numeric = 500, 'Sep: ₹500 more for ₹300';
  assert (j->>'max_total')::numeric = 6300, 'max = 3 × 2,000 + top slab 300';
  j := public.salesman_incentive('00000000-0000-0000-0000-000000000005', '2026-10-01');
  assert (j->>'collected')::numeric = 11440 and (j->>'collection_earned')::numeric = 300 and j->'next_slab' = 'null'::jsonb
     and (j->>'next_slab_gap')::numeric = 0, 'Oct: only verified money counts; top slab';
  j := public.salesman_incentive('00000000-0000-0000-0000-000000000005', '2026-08-01');
  assert j->>'collection_basis' = 'dues_pct', 'earlier months keep the % of dues rule';
end $$;
reset role;

-- The salesman sees his own figure the same way.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$ begin
  assert (public.salesman_incentive(auth.uid(), '2026-09-01')->>'collection_earned')::numeric = 100, 'his own view';
end $$;
reset role;

-- ---------- September payroll ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare
  v_slip uuid; v_line public.hr_payslip_lines%rowtype; v_tot numeric; v_pid uuid; x public.hr_payslips%rowtype;
begin
  v_tot := (public.salesman_incentive('00000000-0000-0000-0000-000000000005', '2026-09-01')->>'total')::numeric;
  assert v_tot >= 100, 'September incentive at least the collection slab';
  perform public.payroll_calculate('2026-09-01');
  select * into x from public.hr_payslips where month = '2026-09-01' and employee_id = (select val from y2 where k = 'sm');
  select * into v_line from public.hr_payslip_lines where payslip_id = x.id and source = 'incentive';
  assert v_line.incentive_month = '2026-09-01' and v_line.incentive_payout_id is null and v_line.amount = v_tot
     and v_line.label = 'Incentive for Sep 2026' and (v_line.detail->>'collection_earned')::numeric = 100, 'estimate on the draft payslip';
  assert x.earnings = 12000 + v_tot and x.net_pay = 12000 + v_tot, 'salary + incentive';
  assert not exists (select 1 from public.incentive_payouts where salesman_id = '00000000-0000-0000-0000-000000000005' and month = '2026-09-01'),
    'nothing approved in Routes while a draft';

  -- approval fixes it in Routes → Incentives
  perform public.payroll_approve('2026-09-01');
  -- (each calculation makes the incentive line again, so look it up by payslip)
  select l.incentive_payout_id into v_pid from public.hr_payslip_lines l where l.payslip_id = x.id and l.source = 'incentive';
  assert (select status = 'approved' and total = v_tot and collected = 500 and collection_earned = 100 and (detail->>'with_salary')::boolean
            from public.incentive_payouts where id = v_pid), 'approved incentive tied to the payslip';
  begin perform public.mark_incentive_paid(v_pid, 'cash'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'This incentive is paid with the salary%' then raise; end if; end;
  -- Routes' own approval leaves him alone (already approved)
  perform public.approve_incentives('2026-09-01', true);
  assert (select count(*) from public.incentive_payouts where salesman_id = '00000000-0000-0000-0000-000000000005' and month = '2026-09-01') = 1, 'one incentive for the month';

  -- reopening removes the fixed incentive and works it out again
  perform public.payroll_reopen('2026-09-01');
  assert not exists (select 1 from public.incentive_payouts where id = v_pid), 'removed on reopen';
  assert (select incentive_payout_id is null and incentive_month = '2026-09-01' from public.hr_payslip_lines where payslip_id = x.id and source = 'incentive'),
    'line back to an estimate';
  perform public.payroll_calculate('2026-09-01');
  assert (select count(*) from public.hr_payslip_lines l join public.hr_payslips s on s.id = l.payslip_id
           where s.month = '2026-09-01' and l.source = 'incentive' and s.employee_id = (select val from y2 where k = 'sm')) = 1, 'still one incentive line';

  -- approve again and pay: the incentive is paid with the salary
  perform public.payroll_approve('2026-09-01');
  select l.incentive_payout_id into v_pid from public.hr_payslip_lines l join public.hr_payslips s on s.id = l.payslip_id
   where s.month = '2026-09-01' and l.source = 'incentive' and s.employee_id = (select val from y2 where k = 'sm');
  select id into v_slip from public.hr_payslips where month = '2026-09-01' and employee_id = (select val from y2 where k = 'sm');
  perform public.payslip_pay(v_slip, 'cash', null, '2026-10-01');
  assert (select status = 'paid' and paid_reference = 'with salary Sep 2026' from public.incentive_payouts where id = v_pid), 'paid with the salary';

  -- an approved month's incentive is not added to a later payslip again
  perform public.payroll_calculate('2026-12-01');
  assert not exists (select 1 from public.hr_payslip_lines l where l.incentive_payout_id = v_pid and l.payslip_id <> v_slip), 'not again in December';
  assert exists (select 1 from public.hr_payslip_lines l join public.hr_payslips s on s.id = l.payslip_id
                  where s.month = '2026-12-01' and l.incentive_month = '2026-12-01' and l.incentive_payout_id is null
                    and s.employee_id = (select val from y2 where k = 'sm')), 'December shows its own estimate';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

\echo y2 collection incentive: all passed
