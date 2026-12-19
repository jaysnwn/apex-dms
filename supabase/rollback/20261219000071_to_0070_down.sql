-- Rollback 0071 (collection incentive by amount collected; incentive with the same
-- month's salary) -> 0070.
-- Refuses while a scheme uses the "amount collected" rule: change that month's
-- scheme back to % of dues first (Routes → Incentives → Scheme). Draft payslip
-- lines carrying a month's incentive estimate are removed (the next
-- recalculation leaves them out); approved and paid incentives stay.
do $$
begin
  if exists (select 1 from public.incentive_schemes where collection_basis <> 'dues_pct') then
    raise exception 'A scheme uses the amount-collected rule; set it back to %% of dues before rolling back 0071';
  end if;
end $$;

do $$
declare v_s uuid;
begin
  for v_s in select distinct payslip_id from public.hr_payslip_lines where source = 'incentive' and incentive_payout_id is null loop
    delete from public.hr_payslip_lines where payslip_id = v_s and source = 'incentive' and incentive_payout_id is null;
    perform public.hr_payslip_totals(v_s);
  end loop;
end $$;

alter table public.hr_payslip_lines drop constraint hr_payslip_lines_incentive_check;
alter table public.hr_payslip_lines drop column detail;
alter table public.hr_payslip_lines drop column incentive_month;
alter table public.hr_payslip_lines add constraint hr_payslip_lines_check1
  check ((source = 'incentive') = (incentive_payout_id is not null));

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

  -- Incentive approved in Routes → Incentives and not paid or on another payslip.
  if v_e.incentive and v_e.user_id is not null then
    for v_p in select p.id, p.month, p.total from public.incentive_payouts p
                where p.tenant_id = v_e.tenant_id and p.salesman_id = v_e.user_id and p.status = 'approved' and p.total > 0
                  and p.month <= v_r.month
                  and not exists (select 1 from public.hr_payslip_lines l where l.incentive_payout_id = p.id)
                order by p.month loop
      insert into public.hr_payslip_lines (payslip_id, kind, label, amount, source, incentive_payout_id, sort_order)
      values (v_id, 'earning', 'Incentive for ' || to_char(v_p.month, 'Mon YYYY'), v_p.total, 'incentive', v_p.id, v_n);
      v_n := v_n + 1;
    end loop;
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

create or replace function public.payroll_approve(p_month date)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  v_id := public.hr_payroll_calc(p_month);
  if date_trunc('month', p_month)::date = date_trunc('month', public.ist_today())::date
     and public.ist_today() < (date_trunc('month', p_month) + interval '1 month - 1 day')::date then
    raise exception 'The month is not over yet; approve it on its last day or later' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.hr_leaves l join public.hr_employees e on e.id = l.employee_id
              where e.tenant_id = public.current_tenant_id() and l.status = 'pending'
                and l.from_date <= (date_trunc('month', p_month) + interval '1 month - 1 day')::date
                and l.to_date >= date_trunc('month', p_month)::date) then
    raise exception 'Some leave requests in % are still waiting; approve or reject them first', to_char(p_month, 'Mon YYYY')
      using errcode = 'P0001', hint = 'LEAVE_PENDING';
  end if;
  if not exists (select 1 from public.hr_payslips where run_id = v_id) then
    raise exception 'There is no payslip to approve' using errcode = 'P0001';
  end if;
  update public.hr_payroll_runs set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = v_id;
  update public.hr_payroll_runs set status = 'paid'
   where id = v_id and not exists (select 1 from public.hr_payslips where run_id = v_id and paid_at is null and net_pay > 0);
end $$;

create or replace function public.payroll_reopen(p_month date)
returns void language plpgsql security definer set search_path = public as $$
declare v_r public.hr_payroll_runs%rowtype;
begin
  if not public.payroll_admin() then raise exception 'Only the Super Administrator can reopen payroll' using errcode = '42501'; end if;
  select * into v_r from public.hr_payroll_runs where tenant_id = public.current_tenant_id() and month = date_trunc('month', p_month)::date for update;
  if v_r.id is null or v_r.status = 'draft' then raise exception 'This payroll is not approved' using errcode = 'P0001'; end if;
  if exists (select 1 from public.hr_payslips where run_id = v_r.id and paid_at is not null) then
    raise exception 'Some payslips are already paid; this payroll cannot be reopened' using errcode = 'P0001';
  end if;
  update public.hr_payroll_runs set status = 'draft', approved_by = null, approved_at = null where id = v_r.id;
end $$;

create or replace function public.salesman_incentive(p_salesman uuid, p_month date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to   date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_s    public.incentive_schemes;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_sales numeric; v_billed int; v_smart int; v_on_track int; v_due numeric; v_coll numeric; v_pct numeric;
  v_returns_other numeric; v_coll_amt numeric; v_max_slab numeric; v_next jsonb;
begin
  if not (public.has_role('super_admin', 'manager') or (public.has_role('salesman') and p_salesman = auth.uid())) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  v_s := public.incentive_scheme_for(v_from);
  if v_s.id is null then return null; end if;

  select coalesce(sum(billed_taxable), 0), count(*) filter (where billed_taxable > 0),
         count(*) filter (where status = 'smart'), count(*) filter (where status = 'on_track'),
         coalesce(sum(due_amount), 0), coalesce(sum(due_collected), 0)
    into v_sales, v_billed, v_smart, v_on_track, v_due, v_coll
    from public.incentive_shops(p_salesman, v_from);

  -- Returns this month against EARLIER months' bills also reduce this month's sales.
  select coalesce(sum(c.taxable_total), 0) into v_returns_other
    from public.credit_notes c
    join public.invoices i on i.id = c.invoice_id
    join public.retailers r on r.id = c.retailer_id
    left join public.routes rt on rt.id = r.route_id
   where c.status = 'issued' and c.note_date between v_from and v_to and i.invoice_date < v_from
     and (r.salesman_id = p_salesman or rt.default_salesman_id = p_salesman);
  v_sales := v_sales - v_returns_other;
  v_pct := case when v_due > 0 then round(v_coll / v_due * 100, 2) else 0 end;
  v_coll_amt := case when v_due > 0 then public.incentive_collection_amount(v_s.collection_slabs, v_pct) else 0 end;
  select max((e->>'amount')::numeric) into v_max_slab from jsonb_array_elements(v_s.collection_slabs) e;
  -- next slab above the current %, to show "collect ₹X more to reach …"
  select e into v_next from jsonb_array_elements(v_s.collection_slabs) e
   where (e->>'min_pct')::numeric > v_pct order by (e->>'min_pct')::numeric limit 1;

  return jsonb_build_object(
    'month', v_from,
    'final_on', v_to + v_s.smart_pay_days + 1,
    'is_final', v_today > v_to + v_s.smart_pay_days,
    'scheme', to_jsonb(v_s),
    'net_sales', round(v_sales, 2),
    'returns_earlier_bills', round(v_returns_other, 2),
    'billed_shops', v_billed,
    'smart_shops', v_smart,
    'on_track_shops', v_on_track,
    'collection_due', round(v_due, 2),
    'collected', round(v_coll, 2),
    'collection_pct', v_pct,
    'next_slab', v_next,
    'next_slab_gap', case when v_next is null then 0 else greatest(round((v_next->>'min_pct')::numeric / 100 * v_due - v_coll, 2), 0) end,
    'sales_earned', case when v_sales >= v_s.sales_target then v_s.sales_amount else 0 end,
    'billed_earned', case when v_billed >= v_s.billed_target then v_s.billed_amount else 0 end,
    'smart_earned', case when v_smart >= v_s.smart_target then v_s.smart_amount else 0 end,
    'collection_earned', v_coll_amt,
    'max_total', v_s.sales_amount + v_s.billed_amount + v_s.smart_amount + coalesce(v_max_slab, 0)
  ) || jsonb_build_object('total',
         (case when v_sales >= v_s.sales_target then v_s.sales_amount else 0 end)
       + (case when v_billed >= v_s.billed_target then v_s.billed_amount else 0 end)
       + (case when v_smart >= v_s.smart_target then v_s.smart_amount else 0 end)
       + v_coll_amt);
end $$;

alter table public.incentive_schemes drop constraint incentive_schemes_slabs_fit_basis;
alter table public.incentive_schemes drop column collection_basis;
drop function public.incentive_collection_slab(jsonb, text, numeric);
drop function public.incentive_slabs_ok(jsonb, text);
