-- =============================================================================
-- HR: employees, holidays, leave, attendance, advances and payroll (0069)
--
-- November 2026 at APEX TRADING CO.: 30 days, Sundays 1, 8, 15, 22, 29 off,
-- 9 Nov a holiday.
--   Clerk    no login, ₹15,000 a month, from April
--   Billing  the billing login (00…03), ₹20,000 a month
--   Salesman the salesman login (00…05), ₹12,000 a month + incentive
--   Packer   no login, ₹500 a day, joined 10 Nov
-- Checked: who may do what, leave days and balances, the day-by-day picture,
-- payroll figures, incentive and advances, the month lock, paying.
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
create temp table hr (k text primary key, val uuid);
grant all on hr to authenticated;

-- ---------- 1. Set up, as the manager ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
begin
  assert (select count(*) from public.hr_leave_types) = 0, 'the migration adds no leave types (no business data)';
  assert public.hr_add_usual_leave_types() = 3, 'the button adds the three usual leave types';
  assert public.hr_add_usual_leave_types() = 0, 'adding them again adds nothing';
  insert into public.hr_holidays (holiday_date, name) values ('2026-11-09', 'Diwali (test)');
  insert into public.hr_employees (full_name, join_date, designation) values ('Test Clerk', '2026-04-01', 'Clerk');
  insert into public.hr_employees (full_name, join_date, user_id) values ('Test Billing', '2026-04-01', '00000000-0000-0000-0000-000000000003');
  insert into public.hr_employees (full_name, join_date, user_id, incentive) values ('Test Salesman', '2026-04-01', '00000000-0000-0000-0000-000000000005', true);
  insert into public.hr_employees (full_name, join_date) values ('Test Packer', '2026-11-10');
  insert into hr select 'clerk', id from public.hr_employees where full_name = 'Test Clerk';
  insert into hr select 'bill', id from public.hr_employees where full_name = 'Test Billing';
  insert into hr select 'sm', id from public.hr_employees where full_name = 'Test Salesman';
  insert into hr select 'pack', id from public.hr_employees where full_name = 'Test Packer';
  insert into hr select code, id from public.hr_leave_types;
  assert (select emp_code from public.hr_employees where id = (select val from hr where k = 'clerk')) ~ '^EMP-[0-9]{3}$', 'automatic employee code';
  -- incentive only with a salesman login
  begin
    insert into public.hr_employees (full_name, join_date, incentive) values ('No Login', '2026-04-01', true); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Incentive is paid only%' then raise; end if; end;
  -- salaries are the Super Admin's
  begin
    insert into public.hr_salaries (employee_id, effective_from, pay_type, amount) values ((select val from hr where k = 'clerk'), '2026-04-01', 'monthly', 1);
    raise exception 'NOT REFUSED';
  exception when insufficient_privilege then null; end;
  begin perform public.payroll_calculate('2026-11-01'); raise exception 'NOT REFUSED';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
insert into public.hr_salaries (employee_id, effective_from, pay_type, amount)
select val, '2026-04-01'::date, 'monthly', 15000 from hr where k = 'clerk' union all
select val, '2026-04-01', 'monthly', 20000 from hr where k = 'bill' union all
select val, '2026-04-01', 'monthly', 12000 from hr where k = 'sm' union all
select val, '2026-11-01', 'daily', 500 from hr where k = 'pack';
reset role;

-- An approved, unpaid incentive for the salesman (Routes → Incentives).
insert into public.incentive_payouts (salesman_id, month, scheme_id, net_sales, billed_shops, smart_shops, collection_due, collected,
  collection_pct, sales_earned, billed_earned, smart_earned, collection_earned, total, detail)
select '00000000-0000-0000-0000-000000000005', '2025-10-01', (select id from public.incentive_schemes order by effective_from limit 1),
       0, 0, 0, 0, 0, 0, 2000, 0, 0, 1500, 3500, '{}'::jsonb
 where not exists (select 1 from public.incentive_payouts where salesman_id = '00000000-0000-0000-0000-000000000005' and month = '2025-10-01');
insert into hr select 'payout', id from public.incentive_payouts where salesman_id = '00000000-0000-0000-0000-000000000005' and month = '2025-10-01';

-- ---------- 2. Leave days and balances ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare b record; c uuid := (select val from hr where k = 'clerk'); p uuid := (select val from hr where k = 'pack');
begin
  -- Sat 7 → Tue 10: Sunday and the holiday are not leave
  assert public.hr_leave_days(c, '2026-11-07', '2026-11-10') = 2, 'Sat + Tue only';
  assert public.hr_leave_days(c, '2026-11-02', '2026-11-02', true) = 0.5, 'half day';
  select * into b from public.hr_leave_balance(c, (select val from hr where k = 'PL'), '26-27');
  assert b.entitled = 12 and b.carried = 0 and b.balance = 12, 'a full year of paid leave';
  select * into b from public.hr_leave_balance(p, (select val from hr where k = 'PL'), '26-27');
  assert b.entitled = 5, 'joined in November: 5 months of 12 days = 5';
  select * into b from public.hr_leave_balance(p, (select val from hr where k = 'SL'), '26-27');
  assert b.entitled = 2.5, '6 days × 5/12, to the half day';
  select * into b from public.hr_leave_balance(c, (select val from hr where k = 'UL'), '26-27');
  assert b.balance is null and b.available is null, 'unpaid leave has no limit';
end $$;

-- ---------- 3. The billing login asks for his own leave ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
do $$
declare v uuid;
begin
  assert public.hr_my_employee_id() = (select val from hr where k = 'bill'), 'he is on the list';
  assert (select count(*) from public.hr_employees) = 1, 'he sees only himself';
  assert (select count(*) from public.hr_salaries) = 1, 'and only his own salary';
  v := public.apply_leave(null, (select val from hr where k = 'PL'), '2026-11-02', '2026-11-03', false, 'Family function');
  insert into hr values ('bill_leave', v);
  assert (select status = 'pending' and days = 2 from public.hr_leaves where id = v), 'waits for approval, 2 days';
  begin perform public.apply_leave((select val from hr where k = 'clerk'), (select val from hr where k = 'PL'), '2026-11-04', '2026-11-04'); raise exception 'NOT REFUSED';
  exception when insufficient_privilege then null; end;
  begin perform public.apply_leave(null, (select val from hr where k = 'PL'), '2026-11-03', '2026-11-04'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'There is already a leave request%' then raise; end if; end;
  begin perform public.apply_leave(null, (select val from hr where k = 'PL'), '2026-11-04', '2026-11-05', true); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm <> 'A half day is one day only' then raise; end if; end;
  begin perform public.apply_leave(null, (select val from hr where k = 'PL'), '2027-03-31', '2027-04-01'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Leave cannot cross 31 March%' then raise; end if; end;
  begin perform public.apply_leave(null, (select val from hr where k = 'PL'), '2026-11-01', '2026-11-01'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'These dates are only weekly offs%' then raise; end if; end;
  begin perform public.decide_leave(v, true); raise exception 'NOT REFUSED';
  exception when insufficient_privilege then null; end;
end $$;

-- The managers hear about it; approving tells him.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
do $$
declare v uuid := (select val from hr where k = 'bill_leave'); c uuid := (select val from hr where k = 'clerk'); p uuid := (select val from hr where k = 'pack');
begin
  assert exists (select 1 from public.notifications where user_id = auth.uid() and kind = 'leave_request'), 'manager notified';
  perform public.decide_leave(v, true, null);
  assert (select status = 'approved' and decided_by = auth.uid() from public.hr_leaves where id = v), 'approved';
  -- entered by the office for the clerk: approved at once, Sunday and holiday not counted
  v := public.apply_leave(c, (select val from hr where k = 'PL'), '2026-11-07', '2026-11-10', false, 'Village');
  assert (select status = 'approved' and days = 2 from public.hr_leaves where id = v), 'office entry approved at once';
  -- the packer has 5 paid days; 6 are refused, unpaid is not limited
  begin perform public.apply_leave(p, (select val from hr where k = 'PL'), '2026-11-23', '2026-11-28'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Only 5 day(s) of Paid leave left%' then raise; end if; end;
  perform public.apply_leave(p, (select val from hr where k = 'UL'), '2026-11-20', '2026-11-20');
  -- a rejection needs a reason
  begin perform public.decide_leave(v, false, ''); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'This request was already%' then raise; end if; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
set role authenticated;
do $$
begin
  assert exists (select 1 from public.notifications where user_id = auth.uid() and kind = 'leave_approved' and url = '/hr/me'), 'he is told';
  assert (select taken = 2 and balance = 10 from public.hr_leave_balance(public.hr_my_employee_id(), (select val from hr where k = 'PL'), '26-27')), 'balance 10';
  begin perform public.cancel_leave((select val from hr where k = 'bill_leave')); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Only a request still waiting%' then raise; end if; end;
end $$;

-- ---------- 4. Attendance ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
do $$
declare c uuid := (select val from hr where k = 'clerk'); d record;
begin
  perform public.hr_mark_day(c, '2026-11-12', 'absent');
  perform public.hr_mark_day(c, '2026-11-13', 'half_day');
  perform public.hr_mark_day(c, '2026-11-14', 'absent');
  perform public.hr_mark_day(c, '2026-11-14', 'present');   -- back to present
  begin perform public.hr_mark_day(c, '2026-11-15', 'absent'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like '% is a weekly off for %' then raise; end if; end;
  begin perform public.hr_mark_day(c, '2026-11-10', 'absent'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like '% is on approved leave%' then raise; end if; end;
  begin perform public.hr_mark_day(c, public.ist_today() + 1, 'absent'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Attendance cannot be marked for a future day' then raise; end if; end;
  assert (select count(*) from public.hr_attendance where employee_id = c) = 2, 'two exceptions kept';
  select count(*) filter (where kind = 'weekly_off') as wo, count(*) filter (where kind = 'holiday') as hol,
         sum(worked) as w, sum(paid_leave) as pl, sum(unpaid_leave) as ul, sum(absent) as ab,
         bool_and(case when kind in ('weekly_off', 'holiday', 'not_employed') then worked + paid_leave + unpaid_leave + absent = 0
                       else worked + paid_leave + unpaid_leave + absent = 1 end) as adds_up
    into d from public.hr_days(c, '2026-11-01', '2026-11-30');
  assert d.wo = 5 and d.hol = 1 and d.pl = 2 and d.ul = 0 and d.ab = 1.5 and d.w = 20.5 and d.adds_up, 'clerk''s November';
end $$;
reset role;

-- ---------- 5. Payroll, as the Super Admin ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
declare
  c uuid := (select val from hr where k = 'clerk'); b uuid := (select val from hr where k = 'bill');
  s uuid := (select val from hr where k = 'sm');    p uuid := (select val from hr where k = 'pack');
  v_run uuid; v_slip uuid; v_line uuid; v_inc numeric; x public.hr_payslips%rowtype;
begin
  perform public.give_advance(c, '2026-11-05', 5000, 2000, 'cash');
  begin perform public.give_advance(c, '2026-11-05', 1000, 2000); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Monthly recovery must be%' then raise; end if; end;
  assert public.payroll_calculate('2026-11-01') = 4, 'four payslips';
  select id into v_run from public.hr_payroll_runs where month = '2026-11-01';
  insert into hr values ('run', v_run);

  select * into x from public.hr_payslips where run_id = v_run and employee_id = c;
  assert x.days_in_month = 30 and x.payable_days = 28.5 and x.base_pay = 14250, 'clerk: 1.5 unpaid days of 30 → ₹14,250';
  assert x.deductions = 2000 and x.net_pay = 12250, 'advance recovery ₹2,000';
  select * into x from public.hr_payslips where run_id = v_run and employee_id = b;
  assert x.paid_leave_days = 2 and x.base_pay = 20000 and x.net_pay = 20000, 'billing: paid leave is paid';
  select * into x from public.hr_payslips where run_id = v_run and employee_id = p;
  assert x.pay_type = 'daily' and x.not_employed_days = 9 and x.unpaid_leave_days = 1 and x.payable_days = 17 and x.base_pay = 8500,
    'packer: 17 days worked × ₹500';
  select coalesce(sum(total), 0) into v_inc from public.incentive_payouts
   where salesman_id = '00000000-0000-0000-0000-000000000005' and status = 'approved' and total > 0 and month <= '2026-11-01';
  select * into x from public.hr_payslips where run_id = v_run and employee_id = s;
  assert v_inc >= 3500 and x.base_pay = 12000 and x.earnings = 12000 + v_inc and x.net_pay = 12000 + v_inc, 'salesman: salary + every approved incentive';
  assert exists (select 1 from public.hr_payslip_lines where payslip_id = x.id and incentive_payout_id = (select val from hr where k = 'payout')
                   and label = 'Incentive for Oct 2025' and amount = 3500), 'the incentive line';

  -- lines by hand, an advance recovery changed, recalculated
  select id into v_slip from public.hr_payslips where run_id = v_run and employee_id = c;
  perform public.payslip_line_save(v_slip, null, 'earning', 'Diwali bonus', 1000);
  perform public.payslip_line_save(v_slip, null, 'deduction', 'Professional tax', 200);
  select id into v_line from public.hr_payslip_lines where payslip_id = v_slip and source = 'advance';
  perform public.payslip_line_save(v_slip, v_line, null, null, 3000);
  perform public.payroll_calculate('2026-11-01');
  select * into x from public.hr_payslips where id = v_slip;
  assert x.earnings = 15250 and x.deductions = 3200 and x.net_pay = 12050, 'bonus, tax and ₹3,000 recovery kept after recalculating';
  begin perform public.payslip_line_delete(v_line); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Only lines added by hand%' then raise; end if; end;
  begin perform public.payslip_line_save(v_slip, v_line, null, null, 20000); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'The advance recovery is more than%' then raise; end if; end;
  begin perform public.payslip_line_save(x.id, (select id from public.hr_payslip_lines where incentive_payout_id is not null limit 1), null, null, 1); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Line not found' and sqlerrm not like 'The incentive comes from%' then raise; end if; end;
end $$;
reset role;

-- A draft payslip is not his to see yet.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
set role authenticated;
do $$ begin assert (select count(*) from public.hr_payslips) = 0, 'no draft payslip'; end $$;
-- A leave still waiting in November stops the approval.
do $$ begin insert into hr values ('late', public.apply_leave(null, (select val from hr where k = 'SL'), '2026-11-25', '2026-11-25')); end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
do $$
begin
  begin perform public.payroll_approve('2026-11-01'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Some leave requests in Nov 2026 are still waiting%' then raise; end if; end;
  perform public.decide_leave((select val from hr where k = 'late'), false, 'Month closed');
  perform public.payroll_approve('2026-11-01');
  assert (select status from public.hr_payroll_runs where id = (select val from hr where k = 'run')) = 'approved', 'approved';
end $$;

-- ---------- 6. The month is locked ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
do $$
begin
  begin insert into public.hr_holidays (holiday_date, name) values ('2026-11-19', 'Late holiday'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Payroll for Nov 2026 is approved%' then raise; end if; end;
  begin perform public.hr_mark_day((select val from hr where k = 'clerk'), '2026-11-17', 'absent'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Payroll for Nov 2026 is approved%' then raise; end if; end;
  begin perform public.apply_leave((select val from hr where k = 'clerk'), (select val from hr where k = 'UL'), '2026-11-30', '2026-12-01'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Payroll for Nov 2026 is approved%' then raise; end if; end;
  begin perform public.cancel_leave((select val from hr where k = 'bill_leave')); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Payroll for Nov 2026 is approved%' then raise; end if; end;
  begin perform public.mark_incentive_paid((select val from hr where k = 'payout'), 'cash'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'This incentive is paid with the salary%' then raise; end if; end;
end $$;

-- He now sees his own payslip, nobody else's.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
do $$
begin
  assert (select count(*) from public.hr_payslips) = 1 and (select net_pay from public.hr_payslips) = 20000, 'his own payslip';
  assert (select count(*) from public.hr_payroll_runs) = 0, 'not the run';
end $$;

-- ---------- 7. Paying ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
do $$
declare v_run uuid := (select val from hr where k = 'run'); v_s uuid; r record;
begin
  select id into v_s from public.hr_payslips where run_id = v_run and employee_id = (select val from hr where k = 'sm');
  begin perform public.payslip_pay(v_s, 'upi'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm <> 'Enter the payment reference' then raise; end if; end;
  perform public.payslip_pay(v_s, 'upi', 'UTR123', '2026-12-01');
  assert (select status = 'paid' and paid_reference like 'UTR123 · with salary Nov 2026' from public.incentive_payouts where id = (select val from hr where k = 'payout')),
    'the incentive is paid with the salary';
  begin perform public.payroll_reopen('2026-11-01'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'Some payslips are already paid%' then raise; end if; end;
  begin perform public.payslip_pay(v_s, 'cash'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm <> 'This payslip is already paid' then raise; end if; end;
  for r in select id from public.hr_payslips where run_id = v_run and paid_at is null loop
    perform public.payslip_pay(r.id, 'cash', null, '2026-12-01');
  end loop;
  assert (select status from public.hr_payroll_runs where id = v_run) = 'paid', 'all paid';
  assert (select recovered = 3000 and outstanding = 2000 from public.hr_advance_list where employee_id = (select val from hr where k = 'clerk')), 'advance: ₹3,000 back, ₹2,000 to go';

  -- December (draft): the rest of the advance only
  perform public.payroll_calculate('2026-12-01');
  assert (select l.amount from public.hr_payslip_lines l join public.hr_payslips s on s.id = l.payslip_id
           where s.month = '2026-12-01' and s.employee_id = (select val from hr where k = 'clerk') and l.source = 'advance') = 2000, 'December takes the last ₹2,000';
  assert not exists (select 1 from public.hr_payslip_lines l join public.hr_payslips s on s.id = l.payslip_id
                      where s.month = '2026-12-01' and l.incentive_payout_id = (select val from hr where k = 'payout')), 'a paid incentive is not paid again';
end $$;
reset role;

-- ---------- 8. Nobody outside the office ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);
set role authenticated;
do $$
begin
  assert public.hr_my_employee_id() is null, 'warehouse login is not on the list';
  assert (select count(*) from public.hr_employees) = 0 and (select count(*) from public.hr_leaves) = 0
     and (select count(*) from public.hr_payslips) = 0 and (select count(*) from public.hr_advance_list) = 0, 'sees nothing';
  assert (select count(*) from public.hr_holidays) >= 1, 'but the holiday list';
  begin perform public.apply_leave(null, (select val from hr where k = 'PL'), '2026-12-21', '2026-12-21'); raise exception 'NOT REFUSED';
  exception when raise_exception then if sqlerrm not like 'You are not on the employee list yet%' then raise; end if; end;
  begin perform public.hr_mark_day((select val from hr where k = 'clerk'), '2026-12-02', 'absent'); raise exception 'NOT REFUSED';
  exception when insufficient_privilege then null; end;
  begin insert into public.hr_holidays (holiday_date, name) values ('2026-12-25', 'Christmas'); raise exception 'NOT REFUSED';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

\echo y1 HR: all passed
