-- Rollback 0069 (HR: employees, holidays, leave, attendance, advances, payroll) -> 0068.
-- Every HR row goes with its table. Incentives paid with a salary stay paid.
drop trigger incentive_payouts_hr_guard on public.incentive_payouts;

drop view public.hr_advance_list;
drop function public.hr_salary_for(uuid, date);   -- returns the salary row type

drop table public.hr_payslip_lines;
drop table public.hr_payslips;
drop table public.hr_payroll_runs;
drop table public.hr_advances;
drop table public.hr_attendance;
drop table public.hr_leaves;
drop table public.hr_leave_adjustments;
drop table public.hr_leave_types;
drop table public.hr_holidays;
drop table public.hr_salaries;
drop table public.hr_employees;

alter table public.incentive_payouts drop constraint incentive_payouts_tenant_id_id_key;

drop function public.hr_add_usual_leave_types();
drop function public.hr_incentive_guard();
drop function public.payslip_pay(uuid, public.payment_method, text, date);
drop function public.payroll_reopen(date);
drop function public.payroll_approve(date);
drop function public.payslip_line_delete(uuid);
drop function public.payslip_line_save(uuid, uuid, text, text, numeric);
drop function public.payroll_calculate(date);
drop function public.hr_payroll_calc(date);
drop function public.hr_calc_payslip(uuid, uuid);
drop function public.hr_payslip_totals(uuid);
drop function public.give_advance(uuid, date, numeric, numeric, public.payment_method, text, text);
drop function public.hr_salary_guard();
drop function public.hr_employee_recount();
drop function public.hr_employee_guard();
drop function public.hr_mark_day(uuid, date, text, text);
drop function public.hr_attendance_guard();
drop function public.hr_holiday_recount();
drop function public.hr_holiday_guard();
drop function public.hr_recount_leaves(uuid, date, date);
drop function public.cancel_leave(uuid, text);
drop function public.decide_leave(uuid, boolean, text);
drop function public.apply_leave(uuid, uuid, date, date, boolean, text);
drop function public.hr_my_leave_url(uuid);
drop function public.hr_notify_admins(text, text, text, text, text, uuid);
drop function public.hr_check_unlocked(date, date);
drop function public.hr_leave_balances(uuid, text);
drop function public.hr_leave_balance(uuid, uuid, text);
drop function public.hr_leave_days(uuid, date, date, boolean);
drop function public.hr_days(uuid, date, date);
drop function public.hr_fy_start(text);
drop function public.hr_month_locked(date);
drop function public.hr_run_open(uuid);
drop function public.hr_my_employee_id();
drop function public.payroll_admin();
drop function public.hr_admin();

-- HR notifications already sent stay; they only link to pages that are gone.
