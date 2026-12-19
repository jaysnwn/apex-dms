-- =============================================================================
-- Collection incentive by money collected; incentive with the same month's
-- salary (0071)
--
-- Asked by Jay 19 Dec 2026: the collection incentive must go by the amount a
-- salesman collected, not by a % of all the dues on his shops ("it will never
-- reach the target"). Apex from December 2026: ₹1,00,000 collected → ₹2,000,
-- ₹1,50,000 → ₹2,500, ₹2,00,000 → ₹3,000, for every salesman. And payroll must
-- show salary + the incentive earned so far, paying a month's incentive with
-- that month's salary.
--
--   1. incentive_schemes.collection_basis: 'dues_pct' (as before: collected on
--      the bills due ÷ those dues) or 'collected' (money collected in the month).
--      Slabs are {"min_pct", "amount"} or {"min_amount", "amount"}.
--   2. "Collected" for the 'collected' rule = payments counted for the salesman
--      (payments.collected_by, as on targets and the Command Center), received,
--      verified by the office, dated in the month. Cancelled / bounced not.
--   3. salesman_incentive answers by the month's rule; nothing else changes for
--      the 'dues_pct' rule.
--   4. Payroll: a salesman's payslip carries the month's incentive as worked
--      out on the day (an estimate while the payroll is a draft). Approving the
--      payroll fixes it: an approved incentive is made in Routes → Incentives,
--      tied to the payslip, and paid with it. Reopening the payroll removes it.
--      An incentive already approved in Routes is used as it is.
--
-- Rollback: supabase/rollback/20261219000071_to_0070_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. The rule
-- -----------------------------------------------------------------------------
create or replace function public.incentive_slabs_ok(p_slabs jsonb, p_basis text)
returns boolean language sql immutable set search_path = public as $$
  select jsonb_typeof(p_slabs) = 'array' and jsonb_array_length(p_slabs) between 1 and 10
     and not exists (
       select 1 from jsonb_array_elements(p_slabs) e
        where jsonb_typeof(e) <> 'object'
           or coalesce((e->>'amount')::numeric, -1) < 0
           or case p_basis
                when 'dues_pct' then coalesce((e->>'min_pct')::numeric, -1) not between 0.01 and 100
                when 'collected' then coalesce((e->>'min_amount')::numeric, 0) <= 0
                else true end)
$$;
revoke all on function public.incentive_slabs_ok(jsonb, text) from public, anon;
grant execute on function public.incentive_slabs_ok(jsonb, text) to authenticated;

alter table public.incentive_schemes
  add column collection_basis text not null default 'dues_pct' check (collection_basis in ('dues_pct', 'collected'));
alter table public.incentive_schemes
  add constraint incentive_schemes_slabs_fit_basis check (public.incentive_slabs_ok(collection_slabs, collection_basis));
comment on column public.incentive_schemes.collection_basis is
  'dues_pct: collected on the bills due ÷ those dues, slabs {min_pct, amount}. collected: money collected in the month, slabs {min_amount, amount}.';

-- The slab paid for a figure: the highest one reached (₹0 below the lowest).
create or replace function public.incentive_collection_slab(p_slabs jsonb, p_basis text, p_value numeric)
returns numeric language sql immutable set search_path = public as $$
  select coalesce((
    select (e->>'amount')::numeric from jsonb_array_elements(p_slabs) e
     where p_value >= (e->>(case when p_basis = 'collected' then 'min_amount' else 'min_pct' end))::numeric
     order by (e->>(case when p_basis = 'collected' then 'min_amount' else 'min_pct' end))::numeric desc limit 1), 0)
$$;
revoke all on function public.incentive_collection_slab(jsonb, text, numeric) from public, anon;
grant execute on function public.incentive_collection_slab(jsonb, text, numeric) to authenticated;

-- -----------------------------------------------------------------------------
-- 2. One salesman's month, by the month's rule
-- -----------------------------------------------------------------------------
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
  v_basis text; v_key text; v_counted numeric; v_gap numeric;
begin
  if not (public.has_role('super_admin', 'manager') or (public.has_role('salesman') and p_salesman = auth.uid())) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  v_s := public.incentive_scheme_for(v_from);
  if v_s.id is null then return null; end if;
  v_basis := v_s.collection_basis;
  v_key := case when v_basis = 'collected' then 'min_amount' else 'min_pct' end;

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

  if v_basis = 'collected' then
    -- Money collected in the month and counted for him, once the office has it.
    select coalesce(sum(p.amount), 0) into v_counted
      from public.payments p
     where p.collected_by = p_salesman and p.status = 'received' and p.verified_at is not null
       and p.payment_date between v_from and v_to;
    v_coll := v_counted;
    v_coll_amt := public.incentive_collection_slab(v_s.collection_slabs, v_basis, v_counted);
    select e into v_next from jsonb_array_elements(v_s.collection_slabs) e
     where (e->>'min_amount')::numeric > v_counted order by (e->>'min_amount')::numeric limit 1;
    v_gap := case when v_next is null then 0 else greatest(round((v_next->>'min_amount')::numeric - v_counted, 2), 0) end;
  else
    v_coll_amt := case when v_due > 0 then public.incentive_collection_slab(v_s.collection_slabs, v_basis, v_pct) else 0 end;
    -- next slab above the current %, to show "collect ₹X more to reach …"
    select e into v_next from jsonb_array_elements(v_s.collection_slabs) e
     where (e->>'min_pct')::numeric > v_pct order by (e->>'min_pct')::numeric limit 1;
    v_gap := case when v_next is null then 0 else greatest(round((v_next->>'min_pct')::numeric / 100 * v_due - v_coll, 2), 0) end;
  end if;
  select max((e->>'amount')::numeric) into v_max_slab from jsonb_array_elements(v_s.collection_slabs) e;

  return jsonb_build_object(
    'month', v_from,
    'final_on', v_to + v_s.smart_pay_days + 1,
    'is_final', v_today > v_to + v_s.smart_pay_days,
    'scheme', to_jsonb(v_s),
    'collection_basis', v_basis,
    'net_sales', round(v_sales, 2),
    'returns_earlier_bills', round(v_returns_other, 2),
    'billed_shops', v_billed,
    'smart_shops', v_smart,
    'on_track_shops', v_on_track,
    'collection_due', round(v_due, 2),
    'collected', round(v_coll, 2),
    'collection_pct', v_pct,
    'next_slab', v_next,
    'next_slab_gap', v_gap,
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

-- -----------------------------------------------------------------------------
-- 3. Payroll: the month's incentive on the month's payslip
-- -----------------------------------------------------------------------------
-- An incentive line is either an approved incentive (incentive_payout_id) or,
-- while the payroll is a draft, the month's figure worked out on the day
-- (incentive_month, with the working in detail).
alter table public.hr_payslip_lines add column incentive_month date check (incentive_month is null or extract(day from incentive_month) = 1);
alter table public.hr_payslip_lines add column detail jsonb;
alter table public.hr_payslip_lines drop constraint hr_payslip_lines_check1;
alter table public.hr_payslip_lines add constraint hr_payslip_lines_incentive_check
  check ((source = 'incentive') = (incentive_payout_id is not null or incentive_month is not null));
comment on column public.hr_payslip_lines.incentive_month is 'The month whose incentive this line pays (worked out live until the payroll is approved).';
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

-- Approve: recalculated once more, the month's incentives fixed, then locked.
create or replace function public.payroll_approve(p_month date)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_l  record;
  v_pid uuid;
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

  -- The month's incentive, as on the payslip, becomes the approved incentive.
  for v_l in select l.id, l.incentive_month, l.amount, l.detail, e.user_id
               from public.hr_payslip_lines l
               join public.hr_payslips s on s.id = l.payslip_id
               join public.hr_employees e on e.id = s.employee_id
              where s.run_id = v_id and l.source = 'incentive' and l.incentive_payout_id is null loop
    insert into public.incentive_payouts (salesman_id, month, scheme_id, net_sales, billed_shops, smart_shops, collection_due,
      collected, collection_pct, sales_earned, billed_earned, smart_earned, collection_earned, total, detail)
    values (v_l.user_id, v_l.incentive_month, (v_l.detail->'scheme'->>'id')::uuid, (v_l.detail->>'net_sales')::numeric,
      (v_l.detail->>'billed_shops')::int, (v_l.detail->>'smart_shops')::int, (v_l.detail->>'collection_due')::numeric,
      (v_l.detail->>'collected')::numeric, (v_l.detail->>'collection_pct')::numeric,
      (v_l.detail->>'sales_earned')::numeric, (v_l.detail->>'billed_earned')::numeric, (v_l.detail->>'smart_earned')::numeric,
      (v_l.detail->>'collection_earned')::numeric, v_l.amount,
      v_l.detail || jsonb_build_object('with_salary', true,
        'shops', (select jsonb_agg(to_jsonb(s)) from public.incentive_shops(v_l.user_id, v_l.incentive_month) s where s.status <> 'not_billed' or s.due_amount > 0)))
    returning id into v_pid;
    update public.hr_payslip_lines set incentive_payout_id = v_pid where id = v_l.id;
  end loop;

  update public.hr_payroll_runs set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = v_id;
  update public.hr_payroll_runs set status = 'paid'
   where id = v_id and not exists (select 1 from public.hr_payslips where run_id = v_id and paid_at is null and net_pay > 0);
end $$;

-- Back to draft while nothing is paid yet; incentives it fixed are worked out again.
create or replace function public.payroll_reopen(p_month date)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_r public.hr_payroll_runs%rowtype;
  v_l record;
begin
  if not public.payroll_admin() then raise exception 'Only the Super Administrator can reopen payroll' using errcode = '42501'; end if;
  select * into v_r from public.hr_payroll_runs where tenant_id = public.current_tenant_id() and month = date_trunc('month', p_month)::date for update;
  if v_r.id is null or v_r.status = 'draft' then raise exception 'This payroll is not approved' using errcode = 'P0001'; end if;
  if exists (select 1 from public.hr_payslips where run_id = v_r.id and paid_at is not null) then
    raise exception 'Some payslips are already paid; this payroll cannot be reopened' using errcode = 'P0001';
  end if;
  for v_l in select l.id, l.incentive_payout_id from public.hr_payslip_lines l join public.hr_payslips s on s.id = l.payslip_id
              join public.incentive_payouts p on p.id = l.incentive_payout_id
              where s.run_id = v_r.id and l.source = 'incentive' and p.status = 'approved' and coalesce((p.detail->>'with_salary')::boolean, false) loop
    update public.hr_payslip_lines set incentive_payout_id = null where id = v_l.id;
    delete from public.incentive_payouts where id = v_l.incentive_payout_id;
  end loop;
  update public.hr_payroll_runs set status = 'draft', approved_by = null, approved_at = null where id = v_r.id;
end $$;

-- -----------------------------------------------------------------------------
-- Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0071 check failed: owner-rights function outside the fence';
  end if;
  if exists (select 1 from public.incentive_schemes where collection_basis <> 'dues_pct') then
    raise exception '0071 check failed: existing schemes keep the %% of dues rule';
  end if;
end $$;
