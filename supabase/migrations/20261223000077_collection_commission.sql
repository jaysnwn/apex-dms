-- =============================================================================
-- Collection incentive: a % of the money collected, without GST (0077)
--
-- Asked by Jay 23 Dec 2026: Nilesh Patole (State Sales Head, joined 1 Nov 2026)
-- earns 2% on sales, counted only when the money is collected, without GST, and
-- payroll must show what he makes each month.
--
--   1. hr_commissions   per employee, from a month: the rate, an optional limit
--                       (only money collected within N days of the bill counts)
--                       and shops left out. History like salaries; Super Admin only.
--   2. What counts, for a month: payments received and verified by the office,
--      dated in the month (and while he was employed), on every shop of the
--      business, as allocated to bills. Each bill's GST is taken out by its own
--      share (taxable ÷ bill total). Never counted: personal customers, the
--      business itself (a shop with the business's own GSTIN, i.e. its own
--      purchases), the shops listed on the rule, money not yet allocated to a
--      bill, and money on bills older than the limit.
--   3. hr_commission_month(employee, month): the working, for HR screens (Super
--      Admin) and the employee himself.
--   4. Payroll: the month's payslip carries a "commission" earning line, worked
--      out again on every calculation while the payroll is a draft; approving
--      the payroll fixes it with the payslip. It cannot be edited; a line added
--      by hand adjusts it.
--
-- Rollback: supabase/rollback/20261223000077_to_0075_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. The rule
-- -----------------------------------------------------------------------------
create table public.hr_commissions (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id),
  employee_id       uuid not null,
  effective_from    date not null check (extract(day from effective_from) = 1),
  rate_pct          numeric(5,2) not null check (rate_pct >= 0 and rate_pct <= 50),
  max_days          integer check (max_days is null or max_days between 1 and 730),
  exclude_retailers uuid[] not null default '{}' check (cardinality(exclude_retailers) <= 200),
  note              text check (note is null or length(note) <= 200),
  created_by        uuid default auth.uid(),
  created_at        timestamptz not null default now(),
  unique (tenant_id, id),
  unique (employee_id, effective_from),
  foreign key (tenant_id, employee_id) references public.hr_employees (tenant_id, id)
);
comment on table public.hr_commissions is
  'Collection incentive: rate_pct % of the money collected in a month, without GST, from effective_from until the next entry (0 = stopped).';
comment on column public.hr_commissions.max_days is 'Only money collected within this many days of the bill date counts; empty = no limit.';
comment on column public.hr_commissions.exclude_retailers is 'Shops whose money never counts (besides personal customers and the business itself).';

do $$
begin
  execute 'create trigger aa_tenant_stamp before insert or update of tenant_id on public.hr_commissions for each row execute function public.tenant_stamp()';
  execute 'create trigger hr_commissions_audit after insert or delete or update on public.hr_commissions for each row execute function public.audit_row()';
  execute 'alter table public.hr_commissions enable row level security';
  execute 'create policy definer_tenant_fence on public.hr_commissions for all to app_definer using (tenant_id = (select public.current_tenant_id())) with check (tenant_id = (select public.current_tenant_id()))';
  execute 'revoke all on public.hr_commissions from public, anon, authenticated';
  execute 'grant select on public.hr_commissions to authenticated';
  execute 'grant all on public.hr_commissions to app_definer';
  -- A view-only Manager changes nothing here (0073).
  execute 'create trigger zz_view_only before insert or update or delete or truncate on public.hr_commissions for each statement execute function public.view_only_guard()';
end $$;

-- Like salaries: Super Admin enters and removes; the employee sees his own.
create policy hr_commissions_select on public.hr_commissions for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.is_active_user())
         and ((select public.payroll_admin()) or employee_id = (select public.hr_my_employee_id())));
grant insert, delete on public.hr_commissions to authenticated;
create policy hr_commissions_insert on public.hr_commissions for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and (select public.payroll_admin()));
create policy hr_commissions_delete on public.hr_commissions for delete to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.payroll_admin()));

-- Shops listed must be shops of this business.
create or replace function public.hr_commission_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.hr_payslips s join public.hr_payroll_runs r on r.id = s.run_id
                where s.employee_id = old.employee_id and r.status <> 'draft' and s.month >= old.effective_from) then
      raise exception 'This incentive rule was used by an approved payroll and stays in the history; add a new one from a later month' using errcode = 'P0001';
    end if;
    return old;
  end if;
  new.exclude_retailers := coalesce((select array_agg(distinct x) from unnest(new.exclude_retailers) x), '{}');
  if exists (select 1 from unnest(new.exclude_retailers) x
              where not exists (select 1 from public.retailers r where r.id = x and r.tenant_id = new.tenant_id)) then
    raise exception 'A shop left out of the incentive was not found' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.hr_commission_guard() from public, anon, authenticated;
create trigger hr_commissions_guard before insert or delete on public.hr_commissions
  for each row execute function public.hr_commission_guard();

-- "2", "2.5" — a rate without trailing zeros, for labels.
create or replace function public.hr_pct_text(p numeric)
returns text language sql immutable set search_path = public as $$
  select case when p = trunc(p) then trunc(p)::text else rtrim(rtrim(p::text, '0'), '.') end
$$;
revoke all on function public.hr_pct_text(numeric) from public, anon;
grant execute on function public.hr_pct_text(numeric) to authenticated;

-- -----------------------------------------------------------------------------
-- 2. One employee's month (internal: no rights check)
-- -----------------------------------------------------------------------------
create or replace function public.hr_commission_calc(p_employee uuid, p_month date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_e     public.hr_employees%rowtype;
  v_c     public.hr_commissions%rowtype;
  v_month date := date_trunc('month', p_month)::date;
  v_from  date;
  v_to    date;
  v_gstin text;
  v_j     jsonb;
begin
  select * into v_e from public.hr_employees where id = p_employee;
  if v_e.id is null then return null; end if;
  select * into v_c from public.hr_commissions
   where employee_id = v_e.id and effective_from <= v_month order by effective_from desc limit 1;
  if v_c.id is null or v_c.rate_pct = 0 then return null; end if;
  v_from := greatest(v_month, v_e.join_date);
  v_to := least((v_month + interval '1 month - 1 day')::date, coalesce(v_e.exit_date, 'infinity'::date));
  select nullif(upper(trim(gstin)), '') into v_gstin from public.company_settings where tenant_id = v_e.tenant_id;

  with pay as (
    select p.id, p.amount, p.payment_date, r.shop_name,
           case when r.is_personal then 'personal'
                when v_gstin is not null and upper(trim(r.gstin)) = v_gstin then 'own_business'
                when r.id = any (v_c.exclude_retailers) then 'listed' end as why
      from public.payments p join public.retailers r on r.id = p.retailer_id
     where p.tenant_id = v_e.tenant_id and p.status = 'received' and p.verified_at is not null
       and p.payment_date between v_from and v_to),
  al as (
    select pay.id, pay.why, pay.shop_name, a.amount as alloc, pay.payment_date - i.invoice_date as age,
           case when i.grand_total > 0 and i.taxable_total > 0 then a.amount * i.taxable_total / i.grand_total else a.amount end as ex
      from pay join public.payment_allocations a on a.payment_id = pay.id and a.refund_id is null
      join public.invoices i on i.id = a.invoice_id),
  counted as (select * from al where why is null and (v_c.max_days is null or age <= v_c.max_days))
  select jsonb_build_object(
    'rule_id', v_c.id, 'rate', v_c.rate_pct, 'max_days', v_c.max_days, 'month', v_month,
    'from', v_from, 'to', v_to, 'as_of', now(),
    'received',    (select coalesce(sum(amount), 0) from pay),
    'personal',    (select coalesce(sum(amount), 0) from pay where why = 'personal'),
    'own_business',(select coalesce(sum(amount), 0) from pay where why = 'own_business'),
    'listed',      (select coalesce(sum(amount), 0) from pay where why = 'listed'),
    'unallocated', (select coalesce(sum(pay.amount - coalesce((select sum(a.amount) from public.payment_allocations a
                                                               where a.payment_id = pay.id and a.refund_id is null), 0)), 0)
                      from pay where why is null),
    'too_old',     (select coalesce(sum(alloc), 0) from al where why is null and v_c.max_days is not null and age > v_c.max_days),
    'collected',   (select coalesce(sum(alloc), 0) from counted),
    'base',        (select round(coalesce(sum(ex), 0), 2) from counted),
    'receipts',    (select count(distinct id) from counted),
    'shops',       (select coalesce(jsonb_agg(jsonb_build_object('shop', shop_name, 'collected', c, 'base', b) order by c desc), '[]'::jsonb)
                      from (select shop_name, sum(alloc) as c, round(sum(ex), 2) as b from counted group by shop_name) s)
  ) into v_j;
  return v_j || jsonb_build_object('amount', round((v_j->>'base')::numeric * v_c.rate_pct / 100, 0));
end $$;
revoke all on function public.hr_commission_calc(uuid, date) from public, anon, authenticated;

-- For the screens: Super Admin for anyone, an employee for himself.
create or replace function public.hr_commission_month(p_employee uuid, p_month date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.hr_employees where id = p_employee and tenant_id = public.current_tenant_id()) then
    raise exception 'Employee not found' using errcode = 'P0001';
  end if;
  if not (public.payroll_admin() or coalesce(p_employee = public.hr_my_employee_id(), false)) then
    raise exception 'Only the Super Administrator or the employee can see this' using errcode = '42501';
  end if;
  if p_month is null then raise exception 'Choose the month' using errcode = 'P0001'; end if;
  return public.hr_commission_calc(p_employee, p_month);
end $$;
revoke all on function public.hr_commission_month(uuid, date) from public, anon;
grant execute on function public.hr_commission_month(uuid, date) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Payroll
-- -----------------------------------------------------------------------------
alter table public.hr_payslip_lines add column commission_month date
  check (commission_month is null or extract(day from commission_month) = 1);
alter table public.hr_payslip_lines drop constraint hr_payslip_lines_source_check;
alter table public.hr_payslip_lines add constraint hr_payslip_lines_source_check
  check (source in ('manual', 'incentive', 'advance', 'commission'));
alter table public.hr_payslip_lines add constraint hr_payslip_lines_commission_check
  check ((source = 'commission') = (commission_month is not null));
comment on column public.hr_payslip_lines.commission_month is 'The month whose collection incentive (hr_commissions) this line pays; the working is in detail.';
comment on column public.hr_payslip_lines.detail is 'The working at the last calculation: salesman_incentive for an incentive line, hr_commission_calc for a commission line.';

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

  delete from public.hr_payslip_lines where payslip_id = v_id and source in ('incentive', 'advance', 'commission') and not edited;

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

  -- Collection incentive (% of money collected, without GST), as it stands today.
  v_j := public.hr_commission_calc(v_e.id, v_r.month);
  if v_j is not null then
    insert into public.hr_payslip_lines (payslip_id, kind, label, amount, source, commission_month, detail, sort_order)
    values (v_id, 'earning',
            left(format('Incentive %s%% on %s collected', public.hr_pct_text((v_j->>'rate')::numeric), public.inr_text((v_j->>'base')::numeric)), 60),
            (v_j->>'amount')::numeric, 'commission', v_r.month, v_j, v_n);
    v_n := v_n + 1;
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
    if v_l.source = 'commission' then
      raise exception 'The collection incentive is worked out from the money collected; add a line by hand to adjust it' using errcode = 'P0001';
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

-- -----------------------------------------------------------------------------
-- Owners: every owner-rights function sits inside the fence
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.hr_commission_guard() owner to app_definer;
alter function public.hr_commission_calc(uuid, date) owner to app_definer;
alter function public.hr_commission_month(uuid, date) owner to app_definer;
alter function public.hr_calc_payslip(uuid, uuid) owner to app_definer;
alter function public.payslip_line_save(uuid, uuid, text, text, numeric) owner to app_definer;
revoke create on schema public from app_definer;

-- -----------------------------------------------------------------------------
-- Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0077 check failed: owner-rights function outside the fence';
  end if;
  if exists (select 1 from public.hr_payslip_lines where source = 'commission') then
    raise exception '0077 check failed: no payslip has a collection incentive yet';
  end if;
end $$;
