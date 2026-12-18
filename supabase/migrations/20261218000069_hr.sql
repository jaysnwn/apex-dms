-- =============================================================================
-- HR: employees, holidays, leave, attendance, advances and payroll (0069)
--
-- Asked by Jay 18 Dec 2026: an HR department in every business on the DMS
-- (Apex, CONQRETE CORP and the rest) — holidays, leave (paid and unpaid),
-- salary calculation, and for a salesman his base salary plus incentive.
--
--   1. hr_employees     everyone on the payroll, with or without a login. An
--                       employee linked to a login sees his own leave and payslips.
--   2. hr_salaries      salary history: monthly salary or a daily wage, from a month.
--   3. hr_holidays      the business's holiday list.
--   4. hr_leave_types   Paid leave, Sick leave, Unpaid leave … (days a year, carry
--                       forward). The leave year is the financial year (April–March).
--      hr_leave_adjustments  opening balances and extra days given by hand.
--   5. hr_leaves        leave requests: pending → approved / rejected / cancelled.
--                       Days count working days only (weekly offs and holidays are
--                       not leave). A half day is one day only.
--   6. hr_attendance    exceptions only: absent or half day. Every other working day
--                       counts as present.
--   7. hr_advances      salary advances, recovered from payslips month by month.
--   8. hr_payroll_runs + hr_payslips + hr_payslip_lines: one run a month.
--      draft (recalculate any time) → approved (the month is locked: its leave,
--      attendance and holidays cannot change) → paid (per payslip).
--
-- Salary rules (hr_days decides every day once, for the screens and the payroll):
--   * Monthly salary: salary ÷ days in the month × payable days, where payable =
--     days in the month − unpaid leave − absences − days before joining / after leaving.
--     Weekly offs, holidays and paid leave are paid.
--   * Daily wage: rate × (days worked + paid leave + holidays). Weekly offs are not paid.
--   * Incentive: an employee marked "gets incentive" and linked to a salesman login
--     gets every approved, unpaid monthly incentive (Routes → Incentives) on his
--     next payslip. Paying the payslip marks that incentive paid.
--   * Advances: the monthly recovery is deducted until the advance is cleared,
--     never more than the payslip has.
--
-- Who: Super Admin and Manager run employees, holidays, leave and attendance.
-- Salaries, advances and payroll: Super Admin only. Everyone sees his own leave
-- and, once a month is approved, his own payslip.
--
-- Rollback: supabase/rollback/20261218000069_to_0068_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tables
-- -----------------------------------------------------------------------------
create table public.hr_employees (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id),
  emp_code     text not null check (emp_code ~ '^[A-Za-z0-9/-]{1,20}$'),
  full_name    text not null check (length(trim(full_name)) between 2 and 80),
  user_id      uuid,
  designation  text check (designation is null or length(designation) <= 60),
  department   text check (department is null or length(department) <= 60),
  mobile       text check (mobile is null or mobile ~ '^[6-9][0-9]{9}$'),
  join_date    date not null,
  exit_date    date check (exit_date is null or exit_date >= join_date),
  weekly_offs  smallint[] not null default '{0}' check (weekly_offs <@ '{0,1,2,3,4,5,6}'::smallint[] and cardinality(weekly_offs) <= 3),
  incentive    boolean not null default false,
  pay_mode     text check (pay_mode is null or pay_mode in ('cash', 'upi', 'bank_transfer')),
  notes        text check (notes is null or length(notes) <= 500),
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, emp_code),
  unique (tenant_id, user_id),
  foreign key (tenant_id, user_id) references public.tenant_members (tenant_id, user_id)
);
comment on column public.hr_employees.weekly_offs is 'Days of the week off: 0 = Sunday … 6 = Saturday.';
comment on column public.hr_employees.incentive is 'Salesman incentive (Routes → Incentives) is paid with the salary. Needs a salesman login.';

create table public.hr_salaries (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id),
  employee_id    uuid not null,
  effective_from date not null check (extract(day from effective_from) = 1),
  pay_type       text not null check (pay_type in ('monthly', 'daily')),
  amount         numeric(12,2) not null check (amount > 0 and amount <= 10000000),
  note           text check (note is null or length(note) <= 200),
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  unique (tenant_id, id),
  unique (employee_id, effective_from),
  foreign key (tenant_id, employee_id) references public.hr_employees (tenant_id, id)
);

create table public.hr_holidays (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id),
  holiday_date date not null,
  name         text not null check (length(trim(name)) between 2 and 60),
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, holiday_date)
);

create table public.hr_leave_types (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id),
  code           text not null check (code ~ '^[A-Z]{1,4}$'),
  name           text not null check (length(trim(name)) between 2 and 40),
  is_paid        boolean not null,
  yearly_days    numeric(4,1) check (yearly_days is null or yearly_days between 0 and 366),
  carry_forward  numeric(4,1) not null default 0 check (carry_forward between 0 and 366),
  half_day       boolean not null default true,
  is_active      boolean not null default true,
  sort_order     integer not null default 0,
  created_at     timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, code)
);
comment on column public.hr_leave_types.yearly_days is 'Days a financial year; empty = no limit (Unpaid leave). A person who joins during the year gets a share by months.';

create table public.hr_leave_adjustments (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id),
  employee_id   uuid not null,
  leave_type_id uuid not null,
  fy            text not null check (fy ~ '^[0-9]{2}-[0-9]{2}$'),
  days          numeric(5,1) not null check (days <> 0 and days between -366 and 366),
  reason        text not null check (length(trim(reason)) between 2 and 200),
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, employee_id) references public.hr_employees (tenant_id, id),
  foreign key (tenant_id, leave_type_id) references public.hr_leave_types (tenant_id, id)
);

create table public.hr_leaves (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id),
  employee_id   uuid not null,
  leave_type_id uuid not null,
  from_date     date not null,
  to_date       date not null,
  half_day      boolean not null default false,
  days          numeric(5,1) not null check (days >= 0),
  reason        text check (reason is null or length(reason) <= 300),
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  applied_by    uuid default auth.uid(),
  applied_at    timestamptz not null default now(),
  decided_by    uuid,
  decided_at    timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 200),
  unique (tenant_id, id),
  check (to_date >= from_date and to_date - from_date <= 92),
  check (not half_day or from_date = to_date),
  check (public.fy_label(from_date) = public.fy_label(to_date)),
  foreign key (tenant_id, employee_id) references public.hr_employees (tenant_id, id),
  foreign key (tenant_id, leave_type_id) references public.hr_leave_types (tenant_id, id)
);
create index hr_leaves_employee_idx on public.hr_leaves (employee_id, from_date);
create index hr_leaves_type_idx on public.hr_leaves (leave_type_id);
create index hr_leaves_pending_idx on public.hr_leaves (tenant_id) where status = 'pending';

create table public.hr_attendance (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id),
  employee_id uuid not null,
  day         date not null,
  mark        text not null check (mark in ('absent', 'half_day')),
  note        text check (note is null or length(note) <= 120),
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (tenant_id, id),
  unique (employee_id, day),
  foreign key (tenant_id, employee_id) references public.hr_employees (tenant_id, id)
);
create index hr_attendance_day_idx on public.hr_attendance (tenant_id, day);

create table public.hr_advances (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id),
  employee_id      uuid not null,
  given_on         date not null,
  amount           numeric(12,2) not null check (amount > 0 and amount <= 10000000),
  monthly_recovery numeric(12,2) not null check (monthly_recovery > 0),
  method           public.payment_method not null default 'cash',
  reference        text check (reference is null or length(reference) <= 60),
  note             text check (note is null or length(note) <= 200),
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  unique (tenant_id, id),
  check (monthly_recovery <= amount),
  foreign key (tenant_id, employee_id) references public.hr_employees (tenant_id, id)
);
create index hr_advances_employee_idx on public.hr_advances (employee_id);

create table public.hr_payroll_runs (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id),
  month         date not null check (extract(day from month) = 1),
  status        text not null default 'draft' check (status in ('draft', 'approved', 'paid')),
  skipped       jsonb not null default '[]'::jsonb,
  calculated_at timestamptz,
  approved_by   uuid,
  approved_at   timestamptz,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, month)
);
comment on column public.hr_payroll_runs.skipped is 'Employees left out at the last calculation and why (no salary for the month).';

create table public.hr_payslips (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id),
  run_id            uuid not null,
  employee_id       uuid not null,
  month             date not null,
  pay_type          text not null check (pay_type in ('monthly', 'daily')),
  rate              numeric(12,2) not null,
  days_in_month     integer not null,
  weekly_off_days   numeric(5,1) not null default 0,
  holiday_days      numeric(5,1) not null default 0,
  worked_days       numeric(5,1) not null default 0,
  paid_leave_days   numeric(5,1) not null default 0,
  unpaid_leave_days numeric(5,1) not null default 0,
  absent_days       numeric(5,1) not null default 0,
  not_employed_days numeric(5,1) not null default 0,
  payable_days      numeric(5,1) not null default 0,
  base_pay          numeric(12,2) not null default 0,
  earnings          numeric(12,2) not null default 0,
  deductions        numeric(12,2) not null default 0,
  net_pay           numeric(12,2) not null default 0 check (net_pay >= 0),
  paid_on           date,
  paid_method       public.payment_method,
  paid_reference    text check (paid_reference is null or length(paid_reference) <= 60),
  paid_by           uuid,
  paid_at           timestamptz,
  updated_at        timestamptz not null default now(),
  unique (tenant_id, id),
  unique (run_id, employee_id),
  foreign key (tenant_id, run_id) references public.hr_payroll_runs (tenant_id, id),
  foreign key (tenant_id, employee_id) references public.hr_employees (tenant_id, id)
);
comment on column public.hr_payslips.earnings is 'Base pay plus every earning line (incentive, bonus …).';
create index hr_payslips_employee_idx on public.hr_payslips (employee_id, month);

-- A payslip line points at an incentive of the same business.
alter table public.incentive_payouts add constraint incentive_payouts_tenant_id_id_key unique (tenant_id, id);

create table public.hr_payslip_lines (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants (id),
  payslip_id          uuid not null,
  kind                text not null check (kind in ('earning', 'deduction')),
  label               text not null check (length(trim(label)) between 1 and 60),
  amount              numeric(12,2) not null check (amount >= 0),
  source              text not null default 'manual' check (source in ('manual', 'incentive', 'advance')),
  advance_id          uuid,
  incentive_payout_id uuid unique,
  edited              boolean not null default false,
  sort_order          integer not null default 0,
  created_at          timestamptz not null default now(),
  unique (tenant_id, id),
  check ((source = 'advance') = (advance_id is not null)),
  check ((source = 'incentive') = (incentive_payout_id is not null)),
  foreign key (tenant_id, payslip_id) references public.hr_payslips (tenant_id, id) on delete cascade,
  foreign key (tenant_id, advance_id) references public.hr_advances (tenant_id, id),
  foreign key (tenant_id, incentive_payout_id) references public.incentive_payouts (tenant_id, id)
);
create index hr_payslip_lines_payslip_idx on public.hr_payslip_lines (payslip_id);
create index hr_payslip_lines_advance_idx on public.hr_payslip_lines (advance_id) where advance_id is not null;

create trigger hr_employees_updated_at before update on public.hr_employees
  for each row execute function public.set_updated_at();
create trigger hr_payslips_updated_at before update on public.hr_payslips
  for each row execute function public.set_updated_at();

-- Stamping, audit, the definer fence and reading rights, as every business table.
do $$
declare t text;
begin
  foreach t in array array['hr_employees', 'hr_salaries', 'hr_holidays', 'hr_leave_types', 'hr_leave_adjustments', 'hr_leaves',
                           'hr_attendance', 'hr_advances', 'hr_payroll_runs', 'hr_payslips', 'hr_payslip_lines'] loop
    execute format('create trigger aa_tenant_stamp before insert or update of tenant_id on public.%I for each row execute function public.tenant_stamp()', t);
    execute format('create trigger %I after insert or delete or update on public.%I for each row execute function public.audit_row()', t || '_audit', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy definer_tenant_fence on public.%I for all to app_definer using (tenant_id = (select public.current_tenant_id())) with check (tenant_id = (select public.current_tenant_id()))', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to app_definer', t);
  end loop;
  -- Employees, leave and advances are never deleted: an employee who leaves gets a
  -- leaving date, a leave is cancelled, an advance stays in the books. (A draft
  -- payslip is worked out again, so it can go.)
  foreach t in array array['hr_employees', 'hr_leaves', 'hr_advances', 'hr_payroll_runs', 'hr_leave_types'] loop
    execute format('create trigger %I before delete on public.%I for each row execute function public.prevent_mutation()', t || '_no_delete', t);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Who may do what
-- -----------------------------------------------------------------------------
create or replace function public.hr_admin()
returns boolean language sql stable set search_path = public as $$
  select public.has_role('super_admin', 'manager')
$$;

create or replace function public.payroll_admin()
returns boolean language sql stable set search_path = public as $$
  select public.has_role('super_admin')
$$;

-- The employee record of the signed-in person in this business (empty if none).
create or replace function public.hr_my_employee_id()
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.hr_employees
   where tenant_id = public.current_tenant_id() and user_id = auth.uid() and auth.uid() is not null
$$;
revoke all on function public.hr_admin(), public.payroll_admin(), public.hr_my_employee_id() from public, anon;
grant execute on function public.hr_admin(), public.payroll_admin(), public.hr_my_employee_id() to authenticated;

create policy hr_employees_select on public.hr_employees for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.is_active_user())
         and ((select public.hr_admin()) or user_id = (select auth.uid())));
grant insert, update on public.hr_employees to authenticated;
create policy hr_employees_insert on public.hr_employees for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and (select public.hr_admin()));
create policy hr_employees_update on public.hr_employees for update to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.hr_admin()))
  with check (tenant_id = (select public.current_tenant_id()) and (select public.hr_admin()));

create policy hr_salaries_select on public.hr_salaries for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.is_active_user())
         and ((select public.payroll_admin()) or employee_id = (select public.hr_my_employee_id())));
grant insert, delete on public.hr_salaries to authenticated;
create policy hr_salaries_insert on public.hr_salaries for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and (select public.payroll_admin()));
create policy hr_salaries_delete on public.hr_salaries for delete to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.payroll_admin()));

create policy hr_holidays_select on public.hr_holidays for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.is_active_user()));
grant insert, update, delete on public.hr_holidays to authenticated;
create policy hr_holidays_insert on public.hr_holidays for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and (select public.hr_admin()));
create policy hr_holidays_update on public.hr_holidays for update to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.hr_admin()))
  with check (tenant_id = (select public.current_tenant_id()) and (select public.hr_admin()));
create policy hr_holidays_delete on public.hr_holidays for delete to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.hr_admin()));

create policy hr_leave_types_select on public.hr_leave_types for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.is_active_user()));
grant insert, update on public.hr_leave_types to authenticated;
create policy hr_leave_types_insert on public.hr_leave_types for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and (select public.hr_admin()));
create policy hr_leave_types_update on public.hr_leave_types for update to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.hr_admin()))
  with check (tenant_id = (select public.current_tenant_id()) and (select public.hr_admin()));

create policy hr_leave_adjustments_select on public.hr_leave_adjustments for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.is_active_user())
         and ((select public.hr_admin()) or employee_id = (select public.hr_my_employee_id())));
grant insert, delete on public.hr_leave_adjustments to authenticated;
create policy hr_leave_adjustments_insert on public.hr_leave_adjustments for insert to authenticated
  with check (tenant_id = (select public.current_tenant_id()) and (select public.hr_admin()));
create policy hr_leave_adjustments_delete on public.hr_leave_adjustments for delete to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.hr_admin()));

-- Leave requests change only through apply_leave / decide_leave / cancel_leave.
create policy hr_leaves_select on public.hr_leaves for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.is_active_user())
         and ((select public.hr_admin()) or employee_id = (select public.hr_my_employee_id())));

create policy hr_attendance_select on public.hr_attendance for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.is_active_user())
         and ((select public.hr_admin()) or employee_id = (select public.hr_my_employee_id())));

create policy hr_advances_select on public.hr_advances for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.is_active_user())
         and ((select public.payroll_admin()) or employee_id = (select public.hr_my_employee_id())));

create policy hr_payroll_runs_select on public.hr_payroll_runs for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.payroll_admin()));

-- A person sees his own payslip once the month is approved. The run table is
-- Super Admin only, so the check reads it with owner rights.
create or replace function public.hr_run_open(p_run uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.hr_payroll_runs where id = p_run and status <> 'draft')
$$;
revoke all on function public.hr_run_open(uuid) from public, anon;
grant execute on function public.hr_run_open(uuid) to authenticated;
create policy hr_payslips_select on public.hr_payslips for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.is_active_user())
         and ((select public.payroll_admin())
              or (employee_id = (select public.hr_my_employee_id()) and public.hr_run_open(run_id))));
create policy hr_payslip_lines_select on public.hr_payslip_lines for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and exists (select 1 from public.hr_payslips s where s.id = hr_payslip_lines.payslip_id));

-- -----------------------------------------------------------------------------
-- 3. Locks: an approved month does not change
-- -----------------------------------------------------------------------------
create or replace function public.hr_month_locked(p_day date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.hr_payroll_runs
                  where tenant_id = public.current_tenant_id()
                    and month = date_trunc('month', p_day)::date and status <> 'draft')
$$;
revoke all on function public.hr_month_locked(date) from public, anon;
grant execute on function public.hr_month_locked(date) to authenticated;

create or replace function public.hr_fy_start(p_fy text)
returns date language sql immutable set search_path = public as $$
  select make_date(2000 + left(p_fy, 2)::int, 4, 1)
$$;
revoke all on function public.hr_fy_start(text) from public, anon;
grant execute on function public.hr_fy_start(text) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Every day of one employee: the single answer for the screens and payroll
-- -----------------------------------------------------------------------------
-- kind: not_employed · holiday · weekly_off · leave · half_leave · absent · half_day · work
-- worked + paid_leave + unpaid_leave + absent add up to 1 on a working day, 0 otherwise.
create or replace function public.hr_days(p_employee uuid, p_from date, p_to date)
returns table (day date, kind text, holiday text, leave_id uuid, leave_type_id uuid, leave_code text,
               worked numeric, paid_leave numeric, unpaid_leave numeric, absent numeric)
language sql stable set search_path = public as $$
  with e as (select * from public.hr_employees where id = p_employee),
  d as (select g::date as day from generate_series(p_from, least(p_to, p_from + 400), interval '1 day') g),
  x as (
    select d.day, e.join_date, e.exit_date, e.weekly_offs,
           h.name as holiday,
           l.id as leave_id, l.leave_type_id, lt.code as leave_code, lt.is_paid, l.half_day,
           a.mark
      from d cross join e
      left join public.hr_holidays h on h.tenant_id = e.tenant_id and h.holiday_date = d.day
      left join lateral (select * from public.hr_leaves l
                          where l.employee_id = e.id and l.status = 'approved' and d.day between l.from_date and l.to_date
                          order by l.applied_at limit 1) l on true
      left join public.hr_leave_types lt on lt.id = l.leave_type_id
      left join public.hr_attendance a on a.employee_id = e.id and a.day = d.day
  )
  select x.day,
         case when x.day < x.join_date or x.day > coalesce(x.exit_date, 'infinity'::date) then 'not_employed'
              when x.holiday is not null then 'holiday'
              when extract(dow from x.day)::smallint = any (x.weekly_offs) then 'weekly_off'
              when x.leave_id is not null and not x.half_day then 'leave'
              when x.leave_id is not null then 'half_leave'
              when x.mark = 'absent' then 'absent'
              when x.mark = 'half_day' then 'half_day'
              else 'work' end,
         x.holiday,
         x.leave_id, x.leave_type_id, x.leave_code,
         w.worked, w.paid_leave, w.unpaid_leave, w.absent
    from x
    cross join lateral (
      select
        case when off then 0
             when x.leave_id is not null and not x.half_day then 0
             when x.leave_id is not null then case when x.mark is not null then 0 else 0.5 end
             when x.mark = 'absent' then 0
             when x.mark = 'half_day' then 0.5
             else 1 end::numeric as worked,
        case when off or x.leave_id is null or not x.is_paid then 0 when x.half_day then 0.5 else 1 end::numeric as paid_leave,
        case when off or x.leave_id is null or x.is_paid then 0 when x.half_day then 0.5 else 1 end::numeric as unpaid_leave,
        case when off then 0
             when x.leave_id is not null and not x.half_day then 0
             when x.leave_id is not null then case when x.mark is not null then 0.5 else 0 end
             when x.mark = 'absent' then 1
             when x.mark = 'half_day' then 0.5
             else 0 end::numeric as absent
        from (select (x.day < x.join_date or x.day > coalesce(x.exit_date, 'infinity'::date)
                      or x.holiday is not null or extract(dow from x.day)::smallint = any (x.weekly_offs)) as off) o
    ) w
   order by x.day
$$;
revoke all on function public.hr_days(uuid, date, date) from public, anon;
grant execute on function public.hr_days(uuid, date, date) to authenticated;

-- Working days a leave takes (weekly offs, holidays and days outside the job do not count).
create or replace function public.hr_leave_days(p_employee uuid, p_from date, p_to date, p_half boolean default false)
returns numeric language sql stable security definer set search_path = public as $$
  select (count(*) * case when p_half then 0.5 else 1 end)::numeric
    from public.hr_employees e
    cross join generate_series(p_from, least(p_to, p_from + 400), interval '1 day') g
   where e.id = p_employee and e.tenant_id = public.current_tenant_id()
     and g::date >= e.join_date and g::date <= coalesce(e.exit_date, 'infinity'::date)
     and not extract(dow from g)::smallint = any (e.weekly_offs)
     and not exists (select 1 from public.hr_holidays h where h.tenant_id = e.tenant_id and h.holiday_date = g::date)
$$;
revoke all on function public.hr_leave_days(uuid, date, date, boolean) from public, anon;
grant execute on function public.hr_leave_days(uuid, date, date, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Leave balance for one financial year
-- -----------------------------------------------------------------------------
-- entitled: the yearly days, a share by months for someone who joined during the
-- year (rounded to half days). carried: what was left last year, up to the type's
-- carry forward. adjusted: opening balances and days given by hand. taken: approved.
-- available = balance − pending requests. Empty figures = no limit.
create or replace function public.hr_leave_balance(p_employee uuid, p_type uuid, p_fy text)
returns table (entitled numeric, carried numeric, adjusted numeric, taken numeric, pending numeric, balance numeric, available numeric)
language plpgsql stable security definer set search_path = public as $$
declare
  v_e  public.hr_employees%rowtype;
  v_t  public.hr_leave_types%rowtype;
  v_from date := public.hr_fy_start(p_fy);
  v_to   date := public.hr_fy_start(p_fy) + interval '1 year - 1 day';
  v_start date;
  v_months int;
  v_prev record;
begin
  select * into v_e from public.hr_employees where id = p_employee and tenant_id = public.current_tenant_id();
  select * into v_t from public.hr_leave_types where id = p_type and tenant_id = public.current_tenant_id();
  if v_e.id is null or v_t.id is null then return; end if;
  if not (public.hr_admin() or v_e.user_id = auth.uid() or auth.uid() is null) then return; end if;

  select coalesce(sum(l.days) filter (where l.status = 'approved'), 0), coalesce(sum(l.days) filter (where l.status = 'pending'), 0)
    into taken, pending
    from public.hr_leaves l
   where l.employee_id = v_e.id and l.leave_type_id = v_t.id and l.from_date between v_from and v_to;

  if v_t.yearly_days is null then
    entitled := null; carried := null; adjusted := null; balance := null; available := null;
    return next; return;
  end if;

  if v_e.join_date > v_to or coalesce(v_e.exit_date, 'infinity'::date) < v_from then
    entitled := 0;
  else
    v_start := date_trunc('month', greatest(v_e.join_date, v_from))::date;
    v_months := 12 - ((extract(year from v_start) - extract(year from v_from)) * 12 + extract(month from v_start) - 4)::int;
    entitled := round(v_t.yearly_days * v_months / 12.0 * 2) / 2;
  end if;

  carried := 0;
  if v_t.carry_forward > 0 and v_e.join_date < v_from then
    select * into v_prev from public.hr_leave_balance(v_e.id, v_t.id, public.fy_label((v_from - 1)));
    carried := least(greatest(coalesce(v_prev.balance, 0), 0), v_t.carry_forward);
  end if;

  select coalesce(sum(a.days), 0) into adjusted
    from public.hr_leave_adjustments a where a.employee_id = v_e.id and a.leave_type_id = v_t.id and a.fy = p_fy;

  balance := entitled + carried + adjusted - taken;
  available := balance - pending;
  return next;
end $$;
revoke all on function public.hr_leave_balance(uuid, uuid, text) from public, anon;
grant execute on function public.hr_leave_balance(uuid, uuid, text) to authenticated;

-- Every active leave type for one employee and year (the balance card).
create or replace function public.hr_leave_balances(p_employee uuid, p_fy text)
returns table (leave_type_id uuid, code text, name text, is_paid boolean, yearly_days numeric,
               entitled numeric, carried numeric, adjusted numeric, taken numeric, pending numeric, balance numeric, available numeric)
language sql stable security definer set search_path = public as $$
  select t.id, t.code, t.name, t.is_paid, t.yearly_days, b.*
    from public.hr_leave_types t
    cross join lateral public.hr_leave_balance(p_employee, t.id, p_fy) b
   where t.tenant_id = public.current_tenant_id() and (t.is_active or b.taken > 0 or b.pending > 0)
   order by t.sort_order, t.name
$$;
revoke all on function public.hr_leave_balances(uuid, text) from public, anon;
grant execute on function public.hr_leave_balances(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Leave requests
-- -----------------------------------------------------------------------------
create or replace function public.hr_check_unlocked(p_from date, p_to date)
returns void language plpgsql stable security definer set search_path = public as $$
declare v_m date;
begin
  for v_m in select generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month')::date loop
    if public.hr_month_locked(v_m) then
      raise exception 'Payroll for % is approved; reopen it first to change that month', to_char(v_m, 'Mon YYYY')
        using errcode = 'P0001', hint = 'HR_MONTH_LOCKED';
    end if;
  end loop;
end $$;
revoke all on function public.hr_check_unlocked(date, date) from public, anon, authenticated;

create or replace function public.hr_notify_admins(p_kind text, p_title text, p_body text, p_url text, p_dedupe text, p_except uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_u uuid;
begin
  for v_u in select user_id from public.tenant_members
              where tenant_id = public.current_tenant_id() and is_active and role in ('super_admin', 'manager')
                and user_id is distinct from p_except loop
    perform public.notify(public.current_tenant_id(), v_u, p_kind, p_title, p_body, p_url, 'info', p_dedupe || ':' || v_u);
  end loop;
end $$;
revoke all on function public.hr_notify_admins(text, text, text, text, text, uuid) from public, anon, authenticated;

-- Where a person reads his own leave: the salesman app for a salesman, HR otherwise.
create or replace function public.hr_my_leave_url(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
  select case when (select role from public.tenant_members where tenant_id = public.current_tenant_id() and user_id = p_user) = 'salesman'
              then '/m/leave' else '/hr/me' end
$$;
revoke all on function public.hr_my_leave_url(uuid) from public, anon, authenticated;

-- Apply for leave. p_employee empty = for myself. Super Admin / Manager may apply for
-- anyone; leave they enter for someone else is approved at once.
create or replace function public.apply_leave(p_employee uuid, p_type uuid, p_from date, p_to date,
                                              p_half boolean default false, p_reason text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_me    uuid := public.hr_my_employee_id();
  v_emp   public.hr_employees%rowtype;
  v_t     public.hr_leave_types%rowtype;
  v_days  numeric;
  v_bal   record;
  v_id    uuid;
  v_auto  boolean;
  v_half  boolean := coalesce(p_half, false);
begin
  if not public.is_active_user() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into v_emp from public.hr_employees
   where id = coalesce(p_employee, v_me) and tenant_id = public.current_tenant_id();
  if v_emp.id is null then
    raise exception '%', case when p_employee is null then 'You are not on the employee list yet; ask the office to add you'
                              else 'Employee not found' end using errcode = 'P0001';
  end if;
  if v_emp.id is distinct from v_me and not public.hr_admin() then
    raise exception 'Only a Manager can enter leave for someone else' using errcode = '42501';
  end if;
  select * into v_t from public.hr_leave_types where id = p_type and tenant_id = public.current_tenant_id() and is_active;
  if v_t.id is null then raise exception 'Choose the type of leave' using errcode = 'P0001'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose the dates (the last day cannot be before the first)' using errcode = 'P0001'; end if;
  if p_to - p_from > 92 then raise exception 'One request can cover at most three months' using errcode = 'P0001'; end if;
  if public.fy_label(p_from) <> public.fy_label(p_to) then
    raise exception 'Leave cannot cross 31 March; make one request up to 31 March and another from 1 April' using errcode = 'P0001';
  end if;
  if v_half and p_from <> p_to then raise exception 'A half day is one day only' using errcode = 'P0001'; end if;
  if v_half and not v_t.half_day then raise exception '% cannot be taken as a half day', v_t.name using errcode = 'P0001'; end if;
  if p_from < v_emp.join_date or p_to > coalesce(v_emp.exit_date, 'infinity'::date) then
    raise exception '% works here from % only', v_emp.full_name, to_char(v_emp.join_date, 'DD Mon YYYY') using errcode = 'P0001';
  end if;
  if length(coalesce(p_reason, '')) > 300 then raise exception 'The reason is too long' using errcode = 'P0001'; end if;
  perform public.hr_check_unlocked(p_from, p_to);

  perform 1 from public.hr_employees where id = v_emp.id for update;   -- one request at a time per person
  if exists (select 1 from public.hr_leaves where employee_id = v_emp.id and status in ('pending', 'approved')
              and daterange(from_date, to_date, '[]') && daterange(p_from, p_to, '[]')) then
    raise exception 'There is already a leave request on these dates' using errcode = 'P0001';
  end if;
  v_days := public.hr_leave_days(v_emp.id, p_from, p_to, v_half);
  if v_days <= 0 then raise exception 'These dates are only weekly offs or holidays; no leave is needed' using errcode = 'P0001'; end if;

  if v_t.yearly_days is not null then
    select * into v_bal from public.hr_leave_balance(v_emp.id, v_t.id, public.fy_label(p_from));
    if v_days > v_bal.available then
      raise exception 'Only % day(s) of % left for %; take the rest as unpaid leave', trim_scale(greatest(v_bal.available, 0)), v_t.name, public.fy_label(p_from)
        using errcode = 'P0001', hint = 'LEAVE_BALANCE';
    end if;
  end if;

  -- Approved at once: an office entry for someone else, or the Super Admin's own.
  v_auto := (v_emp.id is distinct from v_me and public.hr_admin()) or public.has_role('super_admin');
  insert into public.hr_leaves (employee_id, leave_type_id, from_date, to_date, half_day, days, reason, status, decided_by, decided_at)
  values (v_emp.id, v_t.id, p_from, p_to, v_half, v_days, nullif(trim(p_reason), ''),
          case when v_auto then 'approved' else 'pending' end,
          case when v_auto then auth.uid() end, case when v_auto then now() end)
  returning id into v_id;

  if not v_auto then
    perform public.hr_notify_admins('leave_request', 'Leave request: ' || v_emp.full_name,
      format('%s · %s day(s) · %s', v_t.name, trim_scale(v_days),
             case when p_from = p_to then to_char(p_from, 'DD Mon') else to_char(p_from, 'DD Mon') || ' – ' || to_char(p_to, 'DD Mon') end),
      '/hr/leave', 'leave:new:' || v_id, auth.uid());
  end if;
  return v_id;
end $$;
revoke all on function public.apply_leave(uuid, uuid, date, date, boolean, text) from public, anon;
grant execute on function public.apply_leave(uuid, uuid, date, date, boolean, text) to authenticated;

-- Approve or reject a pending request (Super Admin / Manager; a Manager not his own).
create or replace function public.decide_leave(p_leave uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_l   public.hr_leaves%rowtype;
  v_e   public.hr_employees%rowtype;
  v_t   public.hr_leave_types%rowtype;
  v_bal record;
begin
  if not public.hr_admin() then raise exception 'Only a Manager can approve leave' using errcode = '42501'; end if;
  select * into v_l from public.hr_leaves where id = p_leave and tenant_id = public.current_tenant_id() for update;
  if v_l.id is null then raise exception 'Leave request not found' using errcode = 'P0001'; end if;
  if v_l.status <> 'pending' then raise exception 'This request was already %', v_l.status using errcode = 'P0001'; end if;
  select * into v_e from public.hr_employees where id = v_l.employee_id;
  select * into v_t from public.hr_leave_types where id = v_l.leave_type_id;
  if v_e.user_id = auth.uid() and not public.has_role('super_admin') then
    raise exception 'Someone else must approve your own leave' using errcode = '42501';
  end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then raise exception 'Say why the leave is not given' using errcode = 'P0001'; end if;
  if p_approve then
    perform public.hr_check_unlocked(v_l.from_date, v_l.to_date);
    if v_t.yearly_days is not null then
      select * into v_bal from public.hr_leave_balance(v_e.id, v_t.id, public.fy_label(v_l.from_date));
      if v_l.days > v_bal.balance then
        raise exception 'Only % day(s) of % left; reject this and ask for unpaid leave for the rest', trim_scale(greatest(v_bal.balance, 0)), v_t.name
          using errcode = 'P0001', hint = 'LEAVE_BALANCE';
      end if;
    end if;
  end if;
  update public.hr_leaves
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = v_l.id;
  if v_e.user_id is not null then
    perform public.notify(v_e.tenant_id, v_e.user_id, case when p_approve then 'leave_approved' else 'leave_rejected' end,
      case when p_approve then 'Leave approved ✅' else 'Leave not approved' end,
      format('%s · %s day(s) from %s%s', v_t.name, trim_scale(v_l.days), to_char(v_l.from_date, 'DD Mon'),
             coalesce(' — ' || nullif(trim(p_note), ''), '')),
      public.hr_my_leave_url(v_e.user_id), case when p_approve then 'success' else 'danger' end, 'leave:decided:' || v_l.id);
  end if;
end $$;
revoke all on function public.decide_leave(uuid, boolean, text) from public, anon;
grant execute on function public.decide_leave(uuid, boolean, text) to authenticated;

-- Cancel: a person his own pending request; Super Admin / Manager any pending or
-- approved one whose month is not approved yet.
create or replace function public.cancel_leave(p_leave uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_l public.hr_leaves%rowtype;
  v_e public.hr_employees%rowtype;
begin
  select * into v_l from public.hr_leaves where id = p_leave and tenant_id = public.current_tenant_id() for update;
  if v_l.id is null then raise exception 'Leave request not found' using errcode = 'P0001'; end if;
  select * into v_e from public.hr_employees where id = v_l.employee_id;
  if public.hr_admin() then
    if v_l.status not in ('pending', 'approved') then raise exception 'This request is already %', v_l.status using errcode = 'P0001'; end if;
    perform public.hr_check_unlocked(v_l.from_date, v_l.to_date);
  elsif v_e.user_id = auth.uid() and public.is_active_user() then
    if v_l.status <> 'pending' then raise exception 'Only a request still waiting can be withdrawn; ask the office to cancel an approved leave' using errcode = 'P0001'; end if;
  else
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.hr_leaves set status = 'cancelled', decided_by = auth.uid(), decided_at = now(),
         decision_note = coalesce(nullif(trim(p_note), ''), decision_note)
   where id = v_l.id;
end $$;
revoke all on function public.cancel_leave(uuid, text) from public, anon;
grant execute on function public.cancel_leave(uuid, text) to authenticated;

-- A new holiday or weekly off changes how many working days a leave takes.
create or replace function public.hr_recount_leaves(p_employee uuid, p_from date, p_to date)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.hr_leaves l
     set days = public.hr_leave_days(l.employee_id, l.from_date, l.to_date, l.half_day)
   where l.tenant_id = public.current_tenant_id()
     and (p_employee is null or l.employee_id = p_employee)
     and l.status in ('pending', 'approved') and l.to_date >= p_from and l.from_date <= p_to
     and l.days is distinct from public.hr_leave_days(l.employee_id, l.from_date, l.to_date, l.half_day);
end $$;
revoke all on function public.hr_recount_leaves(uuid, date, date) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 7. Guards on holidays, attendance, employees, salaries, adjustments
-- -----------------------------------------------------------------------------
create or replace function public.hr_holiday_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform public.hr_check_unlocked(old.holiday_date, old.holiday_date); end if;
  if tg_op in ('INSERT', 'UPDATE') then perform public.hr_check_unlocked(new.holiday_date, new.holiday_date); end if;
  return coalesce(new, old);
end $$;
revoke all on function public.hr_holiday_guard() from public, anon, authenticated;
create trigger hr_holidays_guard before insert or update or delete on public.hr_holidays
  for each row execute function public.hr_holiday_guard();

create or replace function public.hr_holiday_recount()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_d date := coalesce(new.holiday_date, old.holiday_date);
begin
  perform public.hr_recount_leaves(null, least(v_d, coalesce(old.holiday_date, v_d)), greatest(v_d, coalesce(old.holiday_date, v_d)));
  return null;
end $$;
revoke all on function public.hr_holiday_recount() from public, anon, authenticated;
create trigger hr_holidays_recount after insert or update or delete on public.hr_holidays
  for each row execute function public.hr_holiday_recount();

create or replace function public.hr_attendance_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_e  public.hr_employees%rowtype;
  v_k  text;
begin
  if tg_op in ('UPDATE', 'DELETE') then perform public.hr_check_unlocked(old.day, old.day); end if;
  if tg_op = 'DELETE' then return old; end if;
  perform public.hr_check_unlocked(new.day, new.day);
  select * into v_e from public.hr_employees where id = new.employee_id;
  if new.day > public.ist_today() then raise exception 'Attendance cannot be marked for a future day' using errcode = 'P0001'; end if;
  select kind into v_k from public.hr_days(new.employee_id, new.day, new.day);
  if v_k = 'not_employed' then raise exception '% was not working here on %', v_e.full_name, to_char(new.day, 'DD Mon') using errcode = 'P0001'; end if;
  if v_k in ('holiday', 'weekly_off') then raise exception '% is a % for %', to_char(new.day, 'DD Mon'), replace(v_k, '_', ' '), v_e.full_name using errcode = 'P0001'; end if;
  if v_k = 'leave' then raise exception '% is on approved leave on %; cancel the leave first', v_e.full_name, to_char(new.day, 'DD Mon') using errcode = 'P0001'; end if;
  if v_k = 'half_leave' and new.mark = 'half_day' then
    raise exception '% already has a half day of leave on %; mark the other half absent', v_e.full_name, to_char(new.day, 'DD Mon') using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.hr_attendance_guard() from public, anon, authenticated;
create trigger hr_attendance_guard before insert or update or delete on public.hr_attendance
  for each row execute function public.hr_attendance_guard();

-- Attendance is written through hr_mark_day only (one call per cell).
create or replace function public.hr_mark_day(p_employee uuid, p_day date, p_mark text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hr_admin() then raise exception 'Only a Manager can mark attendance' using errcode = '42501'; end if;
  if not exists (select 1 from public.hr_employees where id = p_employee and tenant_id = public.current_tenant_id()) then
    raise exception 'Employee not found' using errcode = 'P0001';
  end if;
  if p_mark is null or p_mark = 'present' then
    delete from public.hr_attendance where employee_id = p_employee and day = p_day;
  elsif p_mark in ('absent', 'half_day') then
    insert into public.hr_attendance (employee_id, day, mark, note)
    values (p_employee, p_day, p_mark, nullif(trim(p_note), ''))
    on conflict (employee_id, day) do update set mark = excluded.mark, note = excluded.note;
  else
    raise exception 'Mark a day present, absent or half day' using errcode = 'P0001';
  end if;
end $$;
revoke all on function public.hr_mark_day(uuid, date, text, text) from public, anon;
grant execute on function public.hr_mark_day(uuid, date, text, text) to authenticated;

-- Employee: automatic code, a login of this business only, and no change to an
-- approved month through the joining / leaving date or the weekly offs.
create or replace function public.hr_employee_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  new.full_name := trim(new.full_name);
  if tg_op = 'INSERT' and coalesce(trim(new.emp_code), '') = '' then
    select coalesce(max(substring(emp_code from '^EMP-([0-9]+)$')::int), 0) + 1 into v_n
      from public.hr_employees where tenant_id = coalesce(new.tenant_id, public.current_tenant_id());
    new.emp_code := 'EMP-' || lpad(v_n::text, 3, '0');
  end if;
  if new.incentive and (new.user_id is null or not exists (
       select 1 from public.tenant_members m where m.tenant_id = coalesce(new.tenant_id, public.current_tenant_id())
          and m.user_id = new.user_id and m.role = 'salesman')) then
    raise exception 'Incentive is paid only to an employee linked to a salesman login' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' then
    if new.join_date is distinct from old.join_date then
      perform public.hr_check_unlocked(least(new.join_date, old.join_date), greatest(new.join_date, old.join_date));
    end if;
    if new.exit_date is distinct from old.exit_date then
      perform public.hr_check_unlocked(least(coalesce(new.exit_date, old.exit_date), coalesce(old.exit_date, new.exit_date)),
                                       greatest(coalesce(new.exit_date, old.exit_date), coalesce(old.exit_date, new.exit_date)));
    end if;
    if new.weekly_offs is distinct from old.weekly_offs and exists (
         select 1 from public.hr_payroll_runs r where r.tenant_id = new.tenant_id and r.status <> 'draft'
            and r.month >= date_trunc('month', public.ist_today())::date) then
      raise exception 'This month''s payroll is approved; change weekly offs after reopening it' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.hr_employee_guard() from public, anon, authenticated;
create trigger hr_employees_guard before insert or update on public.hr_employees
  for each row execute function public.hr_employee_guard();

create or replace function public.hr_employee_recount()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Leave in months that are still open follows the new weekly offs / dates.
  perform public.hr_recount_leaves(new.id, coalesce((select max(month) + interval '1 month' from public.hr_payroll_runs
                                                      where tenant_id = new.tenant_id and status <> 'draft'), '2000-01-01')::date, 'infinity'::date);
  return null;
end $$;
revoke all on function public.hr_employee_recount() from public, anon, authenticated;
create trigger hr_employees_recount after update of weekly_offs, join_date, exit_date on public.hr_employees
  for each row execute function public.hr_employee_recount();

-- A salary already used by an approved payroll cannot be removed.
create or replace function public.hr_salary_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.hr_payslips s join public.hr_payroll_runs r on r.id = s.run_id
              where s.employee_id = old.employee_id and r.status <> 'draft' and s.month >= old.effective_from) then
    raise exception 'This salary was used by an approved payroll and stays in the history; add a new one from a later month' using errcode = 'P0001';
  end if;
  return old;
end $$;
revoke all on function public.hr_salary_guard() from public, anon, authenticated;
create trigger hr_salaries_guard before delete on public.hr_salaries
  for each row execute function public.hr_salary_guard();

-- -----------------------------------------------------------------------------
-- 8. Advances
-- -----------------------------------------------------------------------------
create or replace function public.give_advance(p_employee uuid, p_date date, p_amount numeric, p_monthly numeric,
                                               p_method public.payment_method default 'cash', p_reference text default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.payroll_admin() then raise exception 'Only the Super Administrator can give salary advances' using errcode = '42501'; end if;
  if not exists (select 1 from public.hr_employees where id = p_employee and tenant_id = public.current_tenant_id()) then
    raise exception 'Employee not found' using errcode = 'P0001';
  end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount' using errcode = 'P0001'; end if;
  if coalesce(p_monthly, 0) <= 0 or p_monthly > p_amount then
    raise exception 'Monthly recovery must be above zero and not more than the advance' using errcode = 'P0001';
  end if;
  if p_date is null or p_date > public.ist_today() then raise exception 'Choose the date it was given (today or earlier)' using errcode = 'P0001'; end if;
  if p_method in ('upi', 'bank_transfer', 'cheque') and coalesce(trim(p_reference), '') = '' then
    raise exception 'Enter the payment reference' using errcode = 'P0001';
  end if;
  insert into public.hr_advances (employee_id, given_on, amount, monthly_recovery, method, reference, note)
  values (p_employee, p_date, round(p_amount, 2), round(p_monthly, 2), p_method, nullif(trim(p_reference), ''), nullif(trim(p_note), ''))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.give_advance(uuid, date, numeric, numeric, public.payment_method, text, text) from public, anon;
grant execute on function public.give_advance(uuid, date, numeric, numeric, public.payment_method, text, text) to authenticated;

-- Recovered = advance lines on approved or paid payslips.
create or replace view public.hr_advance_list with (security_invoker = true) as
select a.id, a.tenant_id, a.employee_id, e.full_name, e.emp_code, a.given_on, a.amount, a.monthly_recovery,
       a.method, a.reference, a.note, a.created_at,
       coalesce(r.recovered, 0)::numeric(12,2) as recovered,
       (a.amount - coalesce(r.recovered, 0))::numeric(12,2) as outstanding
  from public.hr_advances a
  join public.hr_employees e on e.id = a.employee_id
  left join lateral (
    select sum(l.amount) as recovered
      from public.hr_payslip_lines l
      join public.hr_payslips s on s.id = l.payslip_id
     where l.advance_id = a.id and public.hr_run_open(s.run_id)
  ) r on true;
revoke all on public.hr_advance_list from public, anon, authenticated;
grant select on public.hr_advance_list to authenticated;

-- -----------------------------------------------------------------------------
-- 9. Payroll
-- -----------------------------------------------------------------------------
create or replace function public.hr_salary_for(p_employee uuid, p_month date)
returns public.hr_salaries language sql stable security definer set search_path = public as $$
  select * from public.hr_salaries
   where employee_id = p_employee and effective_from <= date_trunc('month', p_month)::date
   order by effective_from desc limit 1
$$;
revoke all on function public.hr_salary_for(uuid, date) from public, anon, authenticated;

-- Totals of one payslip from its lines; advance recovery never takes it below zero.
create or replace function public.hr_payslip_totals(p_payslip uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_s    public.hr_payslips%rowtype;
  v_earn numeric;
  v_ded  numeric;
  v_room numeric;
  v_l    record;
begin
  select * into v_s from public.hr_payslips where id = p_payslip for update;
  select v_s.base_pay + coalesce(sum(amount) filter (where kind = 'earning'), 0) into v_earn
    from public.hr_payslip_lines where payslip_id = p_payslip;
  select coalesce(sum(amount), 0) into v_ded
    from public.hr_payslip_lines where payslip_id = p_payslip and kind = 'deduction' and source <> 'advance';
  if v_ded > v_earn then
    raise exception 'Deductions (%) are more than the earnings (%) on % payslip', public.inr_text(v_ded), public.inr_text(v_earn),
      (select full_name from public.hr_employees where id = v_s.employee_id) using errcode = 'P0001';
  end if;
  v_room := v_earn - v_ded;
  for v_l in select id, amount, edited from public.hr_payslip_lines
              where payslip_id = p_payslip and source = 'advance' order by sort_order, created_at loop
    if v_l.amount > v_room then
      if v_l.edited then
        raise exception 'The advance recovery is more than what is left on the payslip (%)', public.inr_text(v_room) using errcode = 'P0001';
      end if;
      update public.hr_payslip_lines set amount = v_room where id = v_l.id;
      v_ded := v_ded + v_room; v_room := 0;
    else
      v_ded := v_ded + v_l.amount; v_room := v_room - v_l.amount;
    end if;
  end loop;
  update public.hr_payslips set earnings = v_earn, deductions = v_ded, net_pay = v_earn - v_ded where id = p_payslip;
end $$;
revoke all on function public.hr_payslip_totals(uuid) from public, anon, authenticated;

-- Works out one payslip (inside a draft run). Lines typed by hand and edited
-- advance amounts stay; incentive and advance lines are made again.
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
revoke all on function public.hr_calc_payslip(uuid, uuid) from public, anon, authenticated;

-- Prepares or recalculates a month (draft). Returns the run (internal).
create or replace function public.hr_payroll_calc(p_month date)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_to    date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_r     public.hr_payroll_runs%rowtype;
  v_e     record;
  v_msg   text;
  v_skip  jsonb := '[]'::jsonb;
begin
  if not public.payroll_admin() then raise exception 'Only the Super Administrator can run payroll' using errcode = '42501'; end if;
  if p_month is null or v_month > date_trunc('month', public.ist_today())::date then
    raise exception 'Payroll can be prepared for this month or an earlier one' using errcode = 'P0001';
  end if;
  insert into public.hr_payroll_runs (month) values (v_month) on conflict (tenant_id, month) do nothing;
  select * into v_r from public.hr_payroll_runs where tenant_id = public.current_tenant_id() and month = v_month for update;
  if v_r.status <> 'draft' then raise exception 'Payroll for % is already %', to_char(v_month, 'Mon YYYY'), v_r.status using errcode = 'P0001'; end if;

  -- Someone no longer working in the month (dates changed) drops out.
  delete from public.hr_payslips s using public.hr_employees e
   where s.run_id = v_r.id and e.id = s.employee_id
     and (e.join_date > v_to or coalesce(e.exit_date, 'infinity'::date) < v_month);

  for v_e in select id, full_name, emp_code from public.hr_employees
              where tenant_id = public.current_tenant_id() and join_date <= v_to and coalesce(exit_date, 'infinity'::date) >= v_month
              order by full_name loop
    v_msg := public.hr_calc_payslip(v_r.id, v_e.id);
    if v_msg is not null then
      v_skip := v_skip || jsonb_build_object('employee_id', v_e.id, 'name', v_e.full_name, 'code', v_e.emp_code, 'reason', v_msg);
    end if;
  end loop;
  update public.hr_payroll_runs set skipped = v_skip, calculated_at = now() where id = v_r.id;
  return v_r.id;
end $$;
revoke all on function public.hr_payroll_calc(date) from public, anon, authenticated;

-- The button: prepare or recalculate a month. Returns how many payslips it has.
create or replace function public.payroll_calculate(p_month date)
returns integer language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  v_id := public.hr_payroll_calc(p_month);
  return (select count(*) from public.hr_payslips where run_id = v_id);
end $$;
revoke all on function public.payroll_calculate(date) from public, anon;
grant execute on function public.payroll_calculate(date) to authenticated;

-- Add or change a line by hand (draft only). p_line empty = new line. On an
-- advance line only the amount changes (and then stays as typed).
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
revoke all on function public.payslip_line_save(uuid, uuid, text, text, numeric) from public, anon;
grant execute on function public.payslip_line_save(uuid, uuid, text, text, numeric) to authenticated;

create or replace function public.payslip_line_delete(p_line uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_l record;
begin
  if not public.payroll_admin() then raise exception 'Only the Super Administrator can change payslips' using errcode = '42501'; end if;
  select l.*, s.run_id into v_l from public.hr_payslip_lines l join public.hr_payslips s on s.id = l.payslip_id
   where l.id = p_line and l.tenant_id = public.current_tenant_id();
  if v_l.id is null then raise exception 'Line not found' using errcode = 'P0001'; end if;
  if exists (select 1 from public.hr_payroll_runs where id = v_l.run_id and status <> 'draft') then
    raise exception 'This payroll is approved; reopen it to change a payslip' using errcode = 'P0001';
  end if;
  if v_l.source <> 'manual' then
    raise exception 'Only lines added by hand can be removed; set an advance recovery to 0 to skip it this month' using errcode = 'P0001';
  end if;
  delete from public.hr_payslip_lines where id = v_l.id;
  perform public.hr_payslip_totals(v_l.payslip_id);
end $$;
revoke all on function public.payslip_line_delete(uuid) from public, anon;
grant execute on function public.payslip_line_delete(uuid) to authenticated;

-- Approve: recalculated once more, then the month is locked.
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
revoke all on function public.payroll_approve(date) from public, anon;
grant execute on function public.payroll_approve(date) to authenticated;

-- Back to draft while nothing is paid yet.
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
revoke all on function public.payroll_reopen(date) from public, anon;
grant execute on function public.payroll_reopen(date) to authenticated;

-- Pay one payslip. The incentive on it is marked paid in Routes → Incentives too.
create or replace function public.payslip_pay(p_payslip uuid, p_method public.payment_method, p_reference text default null, p_date date default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_s public.hr_payslips%rowtype;
  v_e public.hr_employees%rowtype;
  v_r public.hr_payroll_runs%rowtype;
  v_on date := coalesce(p_date, public.ist_today());
begin
  if not public.payroll_admin() then raise exception 'Only the Super Administrator can record salary payments' using errcode = '42501'; end if;
  select * into v_s from public.hr_payslips where id = p_payslip and tenant_id = public.current_tenant_id() for update;
  if v_s.id is null then raise exception 'Payslip not found' using errcode = 'P0001'; end if;
  select * into v_r from public.hr_payroll_runs where id = v_s.run_id for update;
  if v_r.status = 'draft' then raise exception 'Approve the payroll before paying' using errcode = 'P0001'; end if;
  if v_s.paid_at is not null then raise exception 'This payslip is already paid' using errcode = 'P0001'; end if;
  if p_method is null then raise exception 'Choose how it was paid' using errcode = 'P0001'; end if;
  if p_method in ('upi', 'bank_transfer', 'cheque') and coalesce(trim(p_reference), '') = '' then
    raise exception 'Enter the payment reference' using errcode = 'P0001';
  end if;
  if v_on > public.ist_today() or v_on < v_s.month then raise exception 'Choose the date it was paid' using errcode = 'P0001'; end if;
  update public.hr_payslips set paid_on = v_on, paid_method = p_method, paid_reference = nullif(trim(p_reference), ''),
         paid_by = auth.uid(), paid_at = now()
   where id = v_s.id;
  update public.incentive_payouts p
     set status = 'paid', paid_at = now(), paid_method = p_method, paid_by = auth.uid(),
         paid_reference = left(coalesce(nullif(trim(p_reference), '') || ' · ', '') || 'with salary ' || to_char(v_s.month, 'Mon YYYY'), 60)
    from public.hr_payslip_lines l
   where l.payslip_id = v_s.id and l.incentive_payout_id = p.id and p.status = 'approved';
  if not exists (select 1 from public.hr_payslips where run_id = v_r.id and paid_at is null and net_pay > 0) then
    update public.hr_payroll_runs set status = 'paid' where id = v_r.id;
  end if;
  select * into v_e from public.hr_employees where id = v_s.employee_id;
  if v_e.user_id is not null then
    perform public.notify(v_e.tenant_id, v_e.user_id, 'salary_paid', 'Salary paid 💸',
      format('%s for %s', public.inr_text(v_s.net_pay), to_char(v_s.month, 'Mon YYYY')),
      public.hr_my_leave_url(v_e.user_id), 'success', 'salary:paid:' || v_s.id);
  end if;
end $$;
revoke all on function public.payslip_pay(uuid, public.payment_method, text, date) from public, anon;
grant execute on function public.payslip_pay(uuid, public.payment_method, text, date) to authenticated;

-- An approved incentive that sits on a payslip is paid with that payslip, and is
-- not reopened or paid separately meanwhile.
create or replace function public.hr_incentive_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.hr_payslip_lines l where l.incentive_payout_id = old.id) then
    if tg_op = 'DELETE' then
      raise exception 'This incentive is on a payslip in HR → Payroll; remove it there first (reopen that payroll)' using errcode = 'P0001';
    elsif new.status = 'paid' and old.status <> 'paid' and not exists (
            select 1 from public.hr_payslip_lines l join public.hr_payslips s on s.id = l.payslip_id
             where l.incentive_payout_id = old.id and s.paid_at is not null) then
      raise exception 'This incentive is paid with the salary; pay that payslip in HR → Payroll' using errcode = 'P0001';
    end if;
  end if;
  return coalesce(new, old);
end $$;
revoke all on function public.hr_incentive_guard() from public, anon, authenticated;
create trigger incentive_payouts_hr_guard before update of status or delete on public.incentive_payouts
  for each row execute function public.hr_incentive_guard();

-- -----------------------------------------------------------------------------
-- 10. Usual leave types, for a business that has none yet
-- -----------------------------------------------------------------------------
create or replace function public.hr_add_usual_leave_types()
returns integer language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not public.hr_admin() then raise exception 'Only a Manager can set up leave types' using errcode = '42501'; end if;
  insert into public.hr_leave_types (code, name, is_paid, yearly_days, carry_forward, half_day, sort_order)
  values ('PL', 'Paid leave', true, 12, 12, true, 10),
         ('SL', 'Sick leave', true, 6, 0, true, 20),
         ('UL', 'Unpaid leave', false, null, 0, true, 30)
  on conflict (tenant_id, code) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.hr_add_usual_leave_types() from public, anon;
grant execute on function public.hr_add_usual_leave_types() to authenticated;

-- Every business already on the DMS starts with them.
insert into public.hr_leave_types (tenant_id, code, name, is_paid, yearly_days, carry_forward, half_day, sort_order)
select t.id, v.code, v.name, v.is_paid, v.yearly_days, v.carry_forward, true, v.sort_order
  from public.tenants t
 cross join (values ('PL', 'Paid leave', true, 12::numeric, 12::numeric, 10),
                    ('SL', 'Sick leave', true, 6::numeric, 0::numeric, 20),
                    ('UL', 'Unpaid leave', false, null::numeric, 0::numeric, 30)) v(code, name, is_paid, yearly_days, carry_forward, sort_order);

-- -----------------------------------------------------------------------------
-- Owners: every owner-rights function sits inside the fence
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.hr_my_employee_id() owner to app_definer;
alter function public.hr_run_open(uuid) owner to app_definer;
alter function public.hr_month_locked(date) owner to app_definer;
alter function public.hr_leave_days(uuid, date, date, boolean) owner to app_definer;
alter function public.hr_leave_balance(uuid, uuid, text) owner to app_definer;
alter function public.hr_leave_balances(uuid, text) owner to app_definer;
alter function public.hr_check_unlocked(date, date) owner to app_definer;
alter function public.hr_notify_admins(text, text, text, text, text, uuid) owner to app_definer;
alter function public.hr_my_leave_url(uuid) owner to app_definer;
alter function public.apply_leave(uuid, uuid, date, date, boolean, text) owner to app_definer;
alter function public.decide_leave(uuid, boolean, text) owner to app_definer;
alter function public.cancel_leave(uuid, text) owner to app_definer;
alter function public.hr_recount_leaves(uuid, date, date) owner to app_definer;
alter function public.hr_holiday_guard() owner to app_definer;
alter function public.hr_holiday_recount() owner to app_definer;
alter function public.hr_attendance_guard() owner to app_definer;
alter function public.hr_mark_day(uuid, date, text, text) owner to app_definer;
alter function public.hr_employee_guard() owner to app_definer;
alter function public.hr_employee_recount() owner to app_definer;
alter function public.hr_salary_guard() owner to app_definer;
alter function public.give_advance(uuid, date, numeric, numeric, public.payment_method, text, text) owner to app_definer;
alter function public.hr_salary_for(uuid, date) owner to app_definer;
alter function public.hr_payslip_totals(uuid) owner to app_definer;
alter function public.hr_calc_payslip(uuid, uuid) owner to app_definer;
alter function public.hr_payroll_calc(date) owner to app_definer;
alter function public.payroll_calculate(date) owner to app_definer;
alter function public.payslip_line_save(uuid, uuid, text, text, numeric) owner to app_definer;
alter function public.payslip_line_delete(uuid) owner to app_definer;
alter function public.payroll_approve(date) owner to app_definer;
alter function public.payroll_reopen(date) owner to app_definer;
alter function public.payslip_pay(uuid, public.payment_method, text, date) owner to app_definer;
alter function public.hr_incentive_guard() owner to app_definer;
alter function public.hr_add_usual_leave_types() owner to app_definer;
revoke create on schema public from app_definer;

-- -----------------------------------------------------------------------------
-- Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0069 check failed: owner-rights function outside the fence';
  end if;
  if (select count(*) from public.hr_leave_types) <> 3 * (select count(*) from public.tenants) then
    raise exception '0069 check failed: every business gets the three usual leave types';
  end if;
end $$;
