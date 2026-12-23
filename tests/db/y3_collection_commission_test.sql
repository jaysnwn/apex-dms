-- =============================================================================
-- Collection incentive: a % of the money collected, without GST (0077).
-- Runs after y1 and y2 (their employees, salaries and payroll runs: November
-- paid, December a draft).
--
-- Test Billing (login 00…03) gets 2% from April. Checked: only the Super Admin
-- sets the rule; the month's figure matches the money counted by hand (received,
-- verified, allocated, GST taken out bill by bill; personal customers and the
-- business itself never count); a listed shop and a day limit leave money out;
-- the December draft payslip carries the line, it cannot be edited, it follows
-- the rule on recalculation; the employee sees his own figure, others do not.
-- =============================================================================
\set ON_ERROR_STOP 1
create temp table y3 (k text primary key, val uuid);
grant all on y3 to authenticated;
insert into y3 select 'emp', id from public.hr_employees where full_name = 'Test Billing';
insert into y3 select 'clerk', id from public.hr_employees where full_name = 'Test Clerk';

-- What the rule should count for a month, written out on its own.
create or replace function pg_temp.y3_expected(p_from date, p_to date, p_skip uuid default null)
returns table (collected numeric, base numeric) language sql as $$
  select coalesce(sum(a.amount), 0),
         round(coalesce(sum(case when i.grand_total > 0 and i.taxable_total > 0 then a.amount * i.taxable_total / i.grand_total else a.amount end), 0), 2)
    from public.payments p
    join public.retailers r on r.id = p.retailer_id
    join public.payment_allocations a on a.payment_id = p.id and a.refund_id is null
    join public.invoices i on i.id = a.invoice_id
   where p.status = 'received' and p.verified_at is not null and p.payment_date between p_from and p_to
     and not r.is_personal
     and coalesce(upper(r.gstin), '') <> coalesce((select upper(gstin) from public.company_settings where tenant_id = p.tenant_id), '-')
     and (p_skip is null or r.id <> p_skip)
$$;
grant execute on function pg_temp.y3_expected(date, date, uuid) to authenticated;

-- ---------- Only the Super Admin sets the rule ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$ begin
  begin
    insert into public.hr_commissions (employee_id, effective_from, rate_pct) values ((select val from y3 where k = 'emp'), '2026-04-01', 2);
    raise exception 'NOT REFUSED';
  exception when insufficient_privilege then null; end;
  begin
    perform public.hr_commission_month((select val from y3 where k = 'emp'), '2026-11-01');
    raise exception 'NOT REFUSED';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare
  v_emp uuid := (select val from y3 where k = 'emp');
  j jsonb; e record; v_shop uuid; v_shop_amt numeric; v_all numeric;
begin
  assert public.hr_commission_month(v_emp, '2026-11-01') is null, 'no rule, no figure';
  begin
    insert into public.hr_commissions (employee_id, effective_from, rate_pct) values (v_emp, '2026-04-15', 2);
    raise exception 'NOT REFUSED';
  exception when check_violation then null; end;
  begin
    insert into public.hr_commissions (employee_id, effective_from, rate_pct, exclude_retailers)
    values (v_emp, '2026-04-01', 2, array[gen_random_uuid()]);
    raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'A shop left out%' then raise; end if; end;
  insert into public.hr_commissions (employee_id, effective_from, rate_pct, note) values (v_emp, '2026-04-01', 2, 'y3 test');

  -- November, against the money counted by hand
  j := public.hr_commission_month(v_emp, '2026-11-01');
  select * into e from pg_temp.y3_expected('2026-11-01', '2026-11-30');
  assert e.collected > 0, 'fixture has November collections';
  assert (j->>'collected')::numeric = e.collected and (j->>'base')::numeric = e.base,
    format('November counted %s / %s, expected %s / %s', j->>'collected', j->>'base', e.collected, e.base);
  assert (j->>'amount')::numeric = round(e.base * 0.02, 0), 'amount = 2% of the base, in rupees';
  assert (j->>'base')::numeric <= (j->>'collected')::numeric, 'GST is taken out, never added';
  assert (j->>'rate')::numeric = 2 and j->'max_days' = 'null'::jsonb, 'the rule in the working';
  assert jsonb_array_length(j->'shops') > 0, 'per-shop working';
  -- (November is paid: rules from November stay in the history, so the changes
  -- below are tried on December, a draft.)
  begin
    insert into public.hr_commissions (employee_id, effective_from, rate_pct) values (v_emp, '2026-11-01', 3);
    delete from public.hr_commissions where employee_id = v_emp and effective_from = '2026-11-01';
    raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'This incentive rule was used by an approved payroll%' then raise; end if; end;
  delete from public.hr_commissions where employee_id = v_emp and effective_from = '2026-11-01' and rate_pct = 3;

  j := public.hr_commission_month(v_emp, '2026-12-01');
  select * into e from pg_temp.y3_expected('2026-12-01', '2026-12-31');
  assert e.collected > 0 and (j->>'collected')::numeric = e.collected and (j->>'base')::numeric = e.base, 'December, April rule';
  v_all := (j->>'collected')::numeric;

  -- a listed shop drops out: exactly its money
  select r.id, sum(a.amount) into v_shop, v_shop_amt
    from public.payments p join public.retailers r on r.id = p.retailer_id
    join public.payment_allocations a on a.payment_id = p.id and a.refund_id is null
   where p.status = 'received' and p.verified_at is not null and p.payment_date between '2026-12-01' and '2026-12-31' and not r.is_personal
   group by r.id order by 2 desc limit 1;
  insert into public.hr_commissions (employee_id, effective_from, rate_pct, exclude_retailers) values (v_emp, '2026-12-01', 2, array[v_shop, v_shop]);
  assert (select cardinality(exclude_retailers) from public.hr_commissions where employee_id = v_emp and effective_from = '2026-12-01') = 1, 'listed once';
  j := public.hr_commission_month(v_emp, '2026-12-01');
  select * into e from pg_temp.y3_expected('2026-12-01', '2026-12-31', v_shop);
  assert (j->>'collected')::numeric = e.collected and (j->>'listed')::numeric > 0
     and (j->>'collected')::numeric = v_all - v_shop_amt, 'the listed shop''s money is left out';
  -- November still follows the April rule
  select * into e from pg_temp.y3_expected('2026-11-01', '2026-11-30');
  assert (public.hr_commission_month(v_emp, '2026-11-01')->>'collected')::numeric = e.collected, 'November: the April rule';
  delete from public.hr_commissions where employee_id = v_emp and effective_from = '2026-12-01';

  -- a 1-day limit: money on older bills moves to too_old, nothing is lost
  insert into public.hr_commissions (employee_id, effective_from, rate_pct, max_days) values (v_emp, '2026-12-01', 2, 1);
  j := public.hr_commission_month(v_emp, '2026-12-01');
  assert (j->>'collected')::numeric + (j->>'too_old')::numeric = v_all, 'collected + too old = everything allocated';
  delete from public.hr_commissions where employee_id = v_emp and effective_from = '2026-12-01';

  -- rate 0 stops it
  insert into public.hr_commissions (employee_id, effective_from, rate_pct) values (v_emp, '2026-12-01', 0);
  assert public.hr_commission_month(v_emp, '2026-12-01') is null, 'rate 0 = stopped';
  delete from public.hr_commissions where employee_id = v_emp and effective_from = '2026-12-01';
  assert public.hr_pct_text(2) = '2' and public.hr_pct_text(2.5) = '2.5' and public.hr_pct_text(1.25) = '1.25', 'rate text';
end $$;
reset role;

-- ---------- December draft payroll ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare
  v_emp uuid := (select val from y3 where k = 'emp');
  x public.hr_payslips%rowtype; l public.hr_payslip_lines%rowtype; e record; v_before numeric;
begin
  perform public.payroll_calculate('2026-12-01');
  select * into x from public.hr_payslips where month = '2026-12-01' and employee_id = v_emp;
  select * into strict l from public.hr_payslip_lines where payslip_id = x.id and source = 'commission';
  select * into e from pg_temp.y3_expected('2026-12-01', '2026-12-31');
  assert l.kind = 'earning' and l.commission_month = '2026-12-01' and l.amount = round(e.base * 0.02, 0)
     and (l.detail->>'base')::numeric = e.base, format('December line %s, expected %s', l.amount, round(e.base * 0.02, 0));
  assert l.label = format('Incentive 2%% on %s collected', public.inr_text(e.base)), 'label: ' || l.label;
  assert x.earnings = x.base_pay + (select coalesce(sum(amount), 0) from public.hr_payslip_lines where payslip_id = x.id and kind = 'earning'),
    'the line is in the earnings';
  assert not exists (select 1 from public.hr_payslip_lines s join public.hr_payslips p on p.id = s.payslip_id
                      where s.source = 'commission' and p.employee_id <> v_emp), 'only he has it';
  assert not exists (select 1 from public.hr_payslip_lines s join public.hr_payslips p on p.id = s.payslip_id
                      where s.source = 'commission' and p.month = '2026-11-01'), 'the paid November payroll is untouched';

  -- not edited or removed by hand
  begin perform public.payslip_line_save(x.id, l.id, 'earning', 'More', 1); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'The collection incentive is worked out%' then raise; end if; end;
  begin perform public.payslip_line_delete(l.id); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Only lines added by hand%' then raise; end if; end;

  -- recalculating makes one line again; a new rate shows on the next calculation
  v_before := l.amount;
  perform public.payroll_calculate('2026-12-01');
  assert (select count(*) from public.hr_payslip_lines where payslip_id = x.id and source = 'commission') = 1, 'still one line';
  insert into public.hr_commissions (employee_id, effective_from, rate_pct) values (v_emp, '2026-12-01', 4);
  perform public.payroll_calculate('2026-12-01');
  assert (select amount from public.hr_payslip_lines where payslip_id = x.id and source = 'commission') = round(e.base * 0.04, 0), '4% from December';
  delete from public.hr_commissions where employee_id = v_emp and effective_from = '2026-12-01';
  perform public.payroll_calculate('2026-12-01');
  assert (select amount from public.hr_payslip_lines where payslip_id = x.id and source = 'commission') = v_before, 'back to 2%';
end $$;
reset role;

-- ---------- The employee sees his own; another does not ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
set role authenticated;
do $$ begin
  assert (public.hr_commission_month((select val from y3 where k = 'emp'), '2026-11-01')->>'rate')::numeric = 2, 'his own figure';
  assert (select count(*) from public.hr_commissions) = 1, 'he sees his own rule';
  begin
    perform public.hr_commission_month((select val from y3 where k = 'clerk'), '2026-11-01');
    raise exception 'NOT REFUSED';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);
set role authenticated;
do $$ begin
  assert (select count(*) from public.hr_commissions) = 0, 'a salesman sees no one else''s rule';
end $$;
reset role;

-- Leave December as y2 left it: no collection incentive line.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$ begin
  -- the April rule was used by the paid November payroll: it stays; a 0% rule stops it
  begin
    delete from public.hr_commissions where employee_id = (select val from y3 where k = 'emp');
    raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'This incentive rule was used by an approved payroll%' then raise; end if; end;
  insert into public.hr_commissions (employee_id, effective_from, rate_pct) values ((select val from y3 where k = 'emp'), '2026-12-01', 0);
  perform public.payroll_calculate('2026-12-01');
  assert not exists (select 1 from public.hr_payslip_lines where source = 'commission'), 'stopped, no line';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
select 'y3 collection commission: all passed';
