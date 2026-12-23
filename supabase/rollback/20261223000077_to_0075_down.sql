-- Rollback 0077 (collection incentive: % of money collected, without GST) -> 0075.
-- Draft payslips lose their collection-incentive line (totals worked out again).
-- On an approved or paid payslip the line stays, as a line typed by hand with the
-- same label and amount, so pay already fixed or paid does not change.
do $$
declare v_s uuid;
begin
  for v_s in select distinct l.payslip_id from public.hr_payslip_lines l join public.hr_payslips s on s.id = l.payslip_id
              where l.source = 'commission' and not public.hr_run_open(s.run_id) loop
    delete from public.hr_payslip_lines where payslip_id = v_s and source = 'commission';
    perform public.hr_payslip_totals(v_s);
  end loop;
  -- (only when there is such a line: the update fires the view-only statement guard)
  if exists (select 1 from public.hr_payslip_lines where source = 'commission') then
    update public.hr_payslip_lines set source = 'manual', commission_month = null where source = 'commission';
  end if;
end $$;

alter table public.hr_payslip_lines drop constraint hr_payslip_lines_commission_check;
alter table public.hr_payslip_lines drop constraint hr_payslip_lines_source_check;
alter table public.hr_payslip_lines add constraint hr_payslip_lines_source_check
  check (source in ('manual', 'incentive', 'advance'));
alter table public.hr_payslip_lines drop column commission_month;
comment on column public.hr_payslip_lines.detail is 'For an incentive line: the incentive working (salesman_incentive) at the last calculation.';

create or replace function public.hr_calc_payslip(p_run uuid, p_employee uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_r    public.hr_payroll_runs%rowtype;
  v_e    public.hr_employees%rowtype;
  v_sal  public.hr_salaries;
  v_to   date;
  v_dim  int;
  v_d    record;
  v_pay  numeric;
  v_base numeric;
  v_id   uuid;
  v_p    record;
  v_a    record;
  v_j    jsonb;
  v_n    int := 100;
begin
  select * into v_r from public.hr_payroll_runs where id = p_run;
  select * into v_e from public.hr_employees where id = p_employee;
  v_to := (v_r.month + interval '1 month - 1 day')::date;
  v_dim := extract(day from v_to)::int;
  v_sal := public.hr_salary_for(v_e.id, v_r.month);
  if v_sal.id is null then
    delete from public.hr_payslips where run_id = p_run and employee_id = v_e.id;
    return 'No salary entered for ' || to_char(v_r.month, 'Mon YYYY');
  end if;

  select count(*) filter (where kind = 'weekly_off') as wo, count(*) filter (where kind = 'holiday') as hol,
         count(*) filter (where kind = 'not_employed') as ne,
         sum(worked) as worked, sum(paid_leave) as pl, sum(unpaid_leave) as ul, sum(absent) as ab
    into v_d from public.hr_days(v_e.id, v_r.month, v_to);

  if v_sal.pay_type = 'monthly' then
    v_pay := v_dim - v_d.ne - v_d.ul - v_d.ab;
    v_base := round(v_sal.amount * v_pay / v_dim, 0);
  else
    v_pay := v_d.worked + v_d.pl + v_d.hol;
    v_base := round(v_sal.amount * v_pay, 0);
  end if;

  insert into public.hr_payslips as s (run_id, employee_id, month, pay_type, rate, days_in_month, weekly_off_days, holiday_days,
                                       worked_days, paid_leave_days, unpaid_leave_days, absent_days, not_employed_days, payable_days, base_pay)
  values (p_run, v_e.id, v_r.month, v_sal.pay_type, v_sal.amount, v_dim, v_d.wo, v_d.hol, v_d.worked, v_d.pl, v_d.ul, v_d.ab, v_d.ne, v_pay, v_base)
  on conflict (run_id, employee_id) do update
     set pay_type = excluded.pay_type, rate = excluded.rate, days_in_month = excluded.days_in_month,
         weekly_off_days = excluded.weekly_off_days, holiday_days = excluded.holiday_days, worked_days = excluded.worked_days,
         paid_leave_days = excluded.paid_leave_days, unpaid_leave_days = excluded.unpaid_leave_days, absent_days = excluded.absent_days,
         not_employed_days = excluded.not_employed_days, payable_days = excluded.payable_days, base_pay = excluded.base_pay
  returning id into v_id;

  delete from public.hr_payslip_lines where payslip_id = v_id and source in ('incentive', 'advance') and not edited;

  if v_e.incentive and v_e.user_id is not null then
    -- Incentive approved in Routes → Incentives and not paid or on another payslip.
    for v_p in select p.id, p.month, p.total, p.detail from public.incentive_payouts p
                where p.tenant_id = v_e.tenant_id and p.salesman_id = v_e.user_id and p.status = 'approved' and p.total > 0
                  and p.month <= v_r.month
                  and not exists (select 1 from public.hr_payslip_lines l where l.incentive_payout_id = p.id)
                order by p.month loop
      insert into public.hr_payslip_lines (payslip_id, kind, label, amount, source, incentive_payout_id, incentive_month, detail, sort_order)
      values (v_id, 'earning', 'Incentive for ' || to_char(v_p.month, 'Mon YYYY'), v_p.total, 'incentive', v_p.id, v_p.month,
              v_p.detail - 'shops', v_n);
      v_n := v_n + 1;
    end loop;
    -- This month's incentive, as it stands today, unless already approved or paid.
    if not exists (select 1 from public.incentive_payouts p where p.tenant_id = v_e.tenant_id and p.salesman_id = v_e.user_id and p.month = v_r.month) then
      v_j := public.salesman_incentive(v_e.user_id, v_r.month);
      if v_j is not null then
        insert into public.hr_payslip_lines (payslip_id, kind, label, amount, source, incentive_month, detail, sort_order)
        values (v_id, 'earning', 'Incentive for ' || to_char(v_r.month, 'Mon YYYY'), coalesce((v_j->>'total')::numeric, 0), 'incentive',
                v_r.month, v_j, v_n);
        v_n := v_n + 1;
      end if;
    end if;
  end if;

  -- Advances still owed: the monthly recovery, or what is left of it.
  for v_a in select a.id, a.given_on, a.monthly_recovery,
                    a.amount - coalesce((select sum(l.amount) from public.hr_payslip_lines l join public.hr_payslips s on s.id = l.payslip_id
                                          where l.advance_id = a.id and s.id <> v_id and public.hr_run_open(s.run_id)), 0) as owed
               from public.hr_advances a
              where a.employee_id = v_e.id and a.given_on <= v_to
                and not exists (select 1 from public.hr_payslip_lines l where l.payslip_id = v_id and l.advance_id = a.id)
              order by a.given_on, a.created_at loop
    continue when v_a.owed <= 0;
    insert into public.hr_payslip_lines (payslip_id, kind, label, amount, source, advance_id, sort_order)
    values (v_id, 'deduction', 'Advance of ' || to_char(v_a.given_on, 'DD Mon YYYY'), least(v_a.monthly_recovery, v_a.owed), 'advance', v_a.id, v_n);
    v_n := v_n + 1;
  end loop;

  perform public.hr_payslip_totals(v_id);
  return null;
end $$;

create or replace function public.payslip_line_save(p_payslip uuid, p_line uuid, p_kind text, p_label text, p_amount numeric)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_s  public.hr_payslips%rowtype;
  v_l  public.hr_payslip_lines%rowtype;
  v_id uuid;
begin
  if not public.payroll_admin() then raise exception 'Only the Super Administrator can change payslips' using errcode = '42501'; end if;
  select * into v_s from public.hr_payslips where id = p_payslip and tenant_id = public.current_tenant_id();
  if v_s.id is null then raise exception 'Payslip not found' using errcode = 'P0001'; end if;
  if exists (select 1 from public.hr_payroll_runs where id = v_s.run_id and status <> 'draft') then
    raise exception 'This payroll is approved; reopen it to change a payslip' using errcode = 'P0001';
  end if;
  if p_amount is null or p_amount < 0 or p_amount > 10000000 then raise exception 'Enter an amount of zero or more' using errcode = 'P0001'; end if;
  if p_line is null then
    if p_kind not in ('earning', 'deduction') then raise exception 'Choose earning or deduction' using errcode = 'P0001'; end if;
    if length(trim(coalesce(p_label, ''))) not between 1 and 60 then raise exception 'Name the line (for example Bonus, Overtime, Professional tax)' using errcode = 'P0001'; end if;
    insert into public.hr_payslip_lines (payslip_id, kind, label, amount, source, sort_order)
    values (v_s.id, p_kind, trim(p_label), round(p_amount, 2), 'manual',
            coalesce((select max(sort_order) + 1 from public.hr_payslip_lines where payslip_id = v_s.id and source = 'manual'), 1))
    returning id into v_id;
  else
    select * into v_l from public.hr_payslip_lines where id = p_line and payslip_id = v_s.id;
    if v_l.id is null then raise exception 'Line not found' using errcode = 'P0001'; end if;
    if v_l.source = 'incentive' then
      raise exception 'The incentive comes from Routes → Incentives; change it there' using errcode = 'P0001';
    end if;
    update public.hr_payslip_lines
       set amount = round(p_amount, 2), edited = (source = 'advance'),
           label = case when source = 'manual' and length(trim(coalesce(p_label, ''))) between 1 and 60 then trim(p_label) else label end
     where id = v_l.id;
    v_id := v_l.id;
  end if;
  perform public.hr_payslip_totals(v_s.id);
  return v_id;
end $$;

drop function public.hr_commission_month(uuid, date);
drop function public.hr_commission_calc(uuid, date);
drop function public.hr_pct_text(numeric);
drop table public.hr_commissions;
drop function public.hr_commission_guard();
