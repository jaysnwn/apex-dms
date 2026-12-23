"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { flushPushLater } from "@/lib/push";
import { dbError, formObject, zodMessage } from "@/lib/actions";
import type { FormResult } from "@/components/action-form";

// Every action goes through the database, which checks the role, the dates, the
// balance and the month lock again. These checks only give friendly messages.

type Result = { ok: true } | { ok?: false; error: string };
type DbErr = { message: string; code?: string } | null;

function fail(e: DbErr): { error: string } {
  return { error: dbError(e as never) ?? "Something went wrong" };
}
function refresh() {
  revalidatePath("/hr", "layout");
  revalidatePath("/m/leave");
}

const uuid = z.string().guid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date");
const month = z.string().regex(/^\d{4}-\d{2}$/, "Choose the month");

// ---------- Employees ----------
const EmployeeInput = z.object({
  id: z.string().guid().optional(),
  full_name: z.string().min(2, "Enter the name").max(80),
  emp_code: z.string().max(20).regex(/^[A-Za-z0-9/-]*$/, "Code: letters, numbers, / and - only").optional(),
  designation: z.string().max(60).optional(),
  department: z.string().max(60).optional(),
  mobile: z.string().regex(/^[6-9]\d{9}$/, "Mobile must be a 10-digit Indian number").optional(),
  join_date: isoDate,
  exit_date: isoDate.optional(),
  user_id: z.string().guid().optional(),
  pay_mode: z.enum(["cash", "upi", "bank_transfer"]).optional(),
  notes: z.string().max(500).optional(),
});

export async function saveEmployee(_prev: FormResult, formData: FormData): Promise<FormResult> {
  await requireRole("super_admin", "manager");
  const raw = formObject(formData);
  const clean = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== ""));
  const parsed = EmployeeInput.safeParse(clean);
  if (!parsed.success) return { error: zodMessage(parsed.error) };
  const offs = formData.getAll("weekly_offs").map(Number).filter((n) => n >= 0 && n <= 6);
  if (offs.length > 3) return { error: "At most three weekly offs" };
  const d = parsed.data;
  if (d.exit_date && d.exit_date < d.join_date) return { error: "The leaving date cannot be before the joining date" };
  const row = {
    full_name: d.full_name, designation: d.designation ?? null, department: d.department ?? null, mobile: d.mobile ?? null,
    join_date: d.join_date, exit_date: d.exit_date ?? null, user_id: d.user_id ?? null, pay_mode: d.pay_mode ?? null,
    notes: d.notes ?? null, weekly_offs: offs, incentive: formData.get("incentive") === "on" && !!d.user_id,
    ...(d.emp_code ? { emp_code: d.emp_code.toUpperCase() } : {}),
  };
  const supabase = await createClient();
  if (d.id) {
    const { error } = await supabase.from("hr_employees").update(row).eq("id", d.id);
    if (error) return { error: error.code === "23505" && error.message.includes("user_id") ? "That login is already linked to another employee." : dbError(error) };
    refresh();
    return { ok: "Saved", redirectTo: `/hr/employees/${d.id}` };
  }
  const { data, error } = await supabase.from("hr_employees").insert(row as never).select("id").single();
  if (error) {
    if (error.code === "23505" && error.message.includes("user_id")) return { error: "That login is already linked to another employee." };
    if (error.code === "23505" && error.message.includes("emp_code")) return { error: "Another employee already has this code." };
    return { error: dbError(error) };
  }
  refresh();
  return { ok: "Employee added", redirectTo: `/hr/employees/${data.id}?new=1` };
}

// ---------- Salary ----------
export async function addSalary(input: { employeeId: string; month: string; payType: "monthly" | "daily"; amount: number; note?: string }): Promise<Result> {
  await requireRole("super_admin");
  const p = z.object({
    employeeId: uuid, month, payType: z.enum(["monthly", "daily"]),
    amount: z.number().positive("Enter the amount").max(10000000, "Amount looks too large"), note: z.string().max(200).optional(),
  }).safeParse(input);
  if (!p.success) return { error: zodMessage(p.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("hr_salaries").insert({
    employee_id: p.data.employeeId, effective_from: `${p.data.month}-01`, pay_type: p.data.payType, amount: p.data.amount, note: p.data.note || null,
  } as never);
  if (error) return { error: error.code === "23505" ? "A salary from that month is already entered; remove it first to change it." : dbError(error)! };
  refresh();
  return { ok: true };
}

export async function deleteSalary(id: string): Promise<Result> {
  await requireRole("super_admin");
  if (!uuid.safeParse(id).success) return { error: "Not found" };
  const supabase = await createClient();
  const { error } = await supabase.from("hr_salaries").delete().eq("id", id);
  if (error) return fail(error);
  refresh();
  return { ok: true };
}

// ---------- Collection incentive (% of money collected, without GST) ----------
export async function addCommission(input: {
  employeeId: string; month: string; rate: number; maxDays: number | null; exclude: string[]; note?: string;
}): Promise<Result> {
  await requireRole("super_admin");
  const p = z.object({
    employeeId: uuid, month,
    rate: z.number().min(0, "Enter the % (0 stops the incentive)").max(50, "The % looks too large"),
    maxDays: z.number().int("Days must be a whole number").min(1, "Days must be 1 or more").max(730, "At most 730 days").nullable(),
    exclude: z.array(uuid).max(200, "Too many shops"),
    note: z.string().max(200).optional(),
  }).safeParse(input);
  if (!p.success) return { error: zodMessage(p.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("hr_commissions").insert({
    employee_id: p.data.employeeId, effective_from: `${p.data.month}-01`, rate_pct: Math.round(p.data.rate * 100) / 100,
    max_days: p.data.maxDays, exclude_retailers: p.data.exclude, note: p.data.note || null,
  } as never);
  if (error) return { error: error.code === "23505" ? "An incentive rule from that month is already entered; remove it first to change it." : dbError(error)! };
  refresh();
  return { ok: true };
}

export async function deleteCommission(id: string): Promise<Result> {
  await requireRole("super_admin");
  if (!uuid.safeParse(id).success) return { error: "Not found" };
  const supabase = await createClient();
  const { error } = await supabase.from("hr_commissions").delete().eq("id", id);
  if (error) return fail(error);
  refresh();
  return { ok: true };
}

// ---------- Leave ----------
export async function applyLeave(input: { employeeId: string | null; typeId: string; from: string; to: string; half: boolean; reason?: string }): Promise<Result> {
  await requireRole();
  const p = z.object({
    employeeId: uuid.nullable(), typeId: z.string().guid("Choose the type of leave"), from: isoDate, to: isoDate,
    half: z.boolean(), reason: z.string().max(300).optional(),
  }).safeParse(input);
  if (!p.success) return { error: zodMessage(p.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("apply_leave", {
    p_employee: p.data.employeeId as string, p_type: p.data.typeId, p_from: p.data.from, p_to: p.data.to,
    p_half: p.data.half, p_reason: p.data.reason ?? "",
  });
  if (error) return fail(error);
  refresh();
  await flushPushLater(); // the admins hear about the request
  return { ok: true };
}

export async function decideLeave(id: string, approve: boolean, note?: string): Promise<Result> {
  await requireRole("super_admin", "manager");
  if (!uuid.safeParse(id).success) return { error: "Not found" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("decide_leave", { p_leave: id, p_approve: approve, p_note: note ?? "" });
  if (error) return fail(error);
  refresh();
  return { ok: true };
}

export async function cancelLeave(id: string, note?: string): Promise<Result> {
  await requireRole();
  if (!uuid.safeParse(id).success) return { error: "Not found" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_leave", { p_leave: id, p_note: note ?? "" });
  if (error) return fail(error);
  refresh();
  return { ok: true };
}

export async function addLeaveAdjustment(input: { employeeId: string; typeId: string; fy: string; days: number; reason: string }): Promise<Result> {
  await requireRole("super_admin", "manager");
  const p = z.object({
    employeeId: uuid, typeId: z.string().guid("Choose the type of leave"), fy: z.string().regex(/^\d{2}-\d{2}$/),
    days: z.number().refine((n) => n !== 0 && Math.abs(n) <= 366 && Number.isInteger(n * 2), "Days: a whole or half number, not 0"),
    reason: z.string().min(2, "Say why (for example Opening balance)").max(200),
  }).safeParse(input);
  if (!p.success) return { error: zodMessage(p.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("hr_leave_adjustments").insert({
    employee_id: p.data.employeeId, leave_type_id: p.data.typeId, fy: p.data.fy, days: p.data.days, reason: p.data.reason,
  } as never);
  if (error) return fail(error);
  refresh();
  return { ok: true };
}

export async function deleteLeaveAdjustment(id: string): Promise<Result> {
  await requireRole("super_admin", "manager");
  const supabase = await createClient();
  const { error } = await supabase.from("hr_leave_adjustments").delete().eq("id", id);
  if (error) return fail(error);
  refresh();
  return { ok: true };
}

export async function saveLeaveType(input: { id: string | null; code: string; name: string; is_paid: boolean; yearly_days: number | null; carry_forward: number; half_day: boolean; is_active: boolean; sort_order: number }): Promise<Result> {
  await requireRole("super_admin", "manager");
  const p = z.object({
    id: uuid.nullable(), code: z.string().regex(/^[A-Z]{1,4}$/, "Short code: 1 to 4 capital letters, for example PL"),
    name: z.string().min(2, "Enter the name").max(40), is_paid: z.boolean(),
    yearly_days: z.number().min(0).max(366).nullable(), carry_forward: z.number().min(0).max(366),
    half_day: z.boolean(), is_active: z.boolean(), sort_order: z.number().int().min(0).max(9999),
  }).safeParse({ ...input, code: input.code.trim().toUpperCase() });
  if (!p.success) return { error: zodMessage(p.error) };
  const { id, ...row } = p.data;
  const supabase = await createClient();
  const { error } = id
    ? await supabase.from("hr_leave_types").update(row).eq("id", id)
    : await supabase.from("hr_leave_types").insert(row as never);
  if (error) return { error: error.code === "23505" ? "Another leave type already uses this code." : dbError(error)! };
  refresh();
  return { ok: true };
}

export async function addUsualLeaveTypes(): Promise<Result> {
  await requireRole("super_admin", "manager");
  const supabase = await createClient();
  const { error } = await supabase.rpc("hr_add_usual_leave_types");
  if (error) return fail(error);
  refresh();
  return { ok: true };
}

// ---------- Holidays ----------
export async function addHolidays(rows: { date: string; name: string }[]): Promise<Result> {
  await requireRole("super_admin", "manager");
  const p = z.array(z.object({ date: isoDate, name: z.string().trim().min(2, "Name the holiday").max(60) })).min(1).max(40).safeParse(rows);
  if (!p.success) return { error: zodMessage(p.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("hr_holidays").upsert(p.data.map((r) => ({ holiday_date: r.date, name: r.name })) as never, { onConflict: "tenant_id,holiday_date", ignoreDuplicates: true });
  if (error) return fail(error);
  refresh();
  return { ok: true };
}

export async function deleteHoliday(id: string): Promise<Result> {
  await requireRole("super_admin", "manager");
  const supabase = await createClient();
  const { error } = await supabase.from("hr_holidays").delete().eq("id", id);
  if (error) return fail(error);
  refresh();
  return { ok: true };
}

// ---------- Attendance ----------
export async function markDay(employeeId: string, day: string, mark: "present" | "absent" | "half_day"): Promise<Result> {
  await requireRole("super_admin", "manager");
  if (!uuid.safeParse(employeeId).success || !isoDate.safeParse(day).success) return { error: "Not found" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("hr_mark_day", { p_employee: employeeId, p_day: day, p_mark: mark, p_note: "" });
  if (error) return fail(error);
  revalidatePath("/hr/attendance");
  return { ok: true };
}

// ---------- Advances ----------
export async function giveAdvance(input: { employeeId: string; date: string; amount: number; monthly: number; method: "cash" | "upi" | "bank_transfer"; reference?: string; note?: string }): Promise<Result> {
  await requireRole("super_admin");
  const p = z.object({
    employeeId: z.string().guid("Choose the employee"), date: isoDate, amount: z.number().positive("Enter the amount"),
    monthly: z.number().positive("Enter the monthly recovery"), method: z.enum(["cash", "upi", "bank_transfer"]),
    reference: z.string().max(60).optional(), note: z.string().max(200).optional(),
  }).safeParse(input);
  if (!p.success) return { error: zodMessage(p.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("give_advance", {
    p_employee: p.data.employeeId, p_date: p.data.date, p_amount: p.data.amount, p_monthly: p.data.monthly,
    p_method: p.data.method, p_reference: p.data.reference ?? "", p_note: p.data.note ?? "",
  });
  if (error) return fail(error);
  refresh();
  return { ok: true };
}

// ---------- Payroll ----------
export async function payrollStep(step: "calculate" | "approve" | "reopen", monthIso: string): Promise<Result> {
  await requireRole("super_admin");
  if (!isoDate.safeParse(monthIso).success) return { error: "Choose the month" };
  const supabase = await createClient();
  const fn = step === "calculate" ? "payroll_calculate" : step === "approve" ? "payroll_approve" : "payroll_reopen";
  const { error } = await supabase.rpc(fn, { p_month: monthIso });
  if (error) return fail(error);
  refresh();
  return { ok: true };
}

export async function savePayslipLine(input: { payslipId: string; lineId: string | null; kind: "earning" | "deduction" | null; label: string; amount: number }): Promise<Result> {
  await requireRole("super_admin");
  const p = z.object({
    payslipId: uuid, lineId: uuid.nullable(), kind: z.enum(["earning", "deduction"]).nullable(),
    label: z.string().max(60), amount: z.number().min(0, "Enter an amount of zero or more").max(10000000),
  }).safeParse(input);
  if (!p.success) return { error: zodMessage(p.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("payslip_line_save", {
    p_payslip: p.data.payslipId, p_line: p.data.lineId as string, p_kind: (p.data.kind ?? "") as string, p_label: p.data.label, p_amount: p.data.amount,
  });
  if (error) return fail(error);
  refresh();
  return { ok: true };
}

export async function deletePayslipLine(id: string): Promise<Result> {
  await requireRole("super_admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("payslip_line_delete", { p_line: id });
  if (error) return fail(error);
  refresh();
  return { ok: true };
}

export async function payPayslip(input: { payslipId: string; method: "cash" | "upi" | "bank_transfer"; reference?: string; date: string }): Promise<Result> {
  await requireRole("super_admin");
  const p = z.object({ payslipId: uuid, method: z.enum(["cash", "upi", "bank_transfer"]), reference: z.string().max(60).optional(), date: isoDate }).safeParse(input);
  if (!p.success) return { error: zodMessage(p.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("payslip_pay", { p_payslip: p.data.payslipId, p_method: p.data.method, p_reference: p.data.reference ?? "", p_date: p.data.date });
  if (error) return fail(error);
  refresh();
  revalidatePath("/routes/incentives");
  return { ok: true };
}
