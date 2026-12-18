// HR: labels, dates and the shapes the HR pages share. The database decides
// every figure (hr_days, hr_leave_balance, payroll); this file only formats.

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export const LEAVE_STATUS: Record<string, { label: string; tone: "amber" | "green" | "red" | "slate" }> = {
  pending: { label: "Waiting", tone: "amber" },
  approved: { label: "Approved", tone: "green" },
  rejected: { label: "Not approved", tone: "red" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

export const RUN_STATUS: Record<string, { label: string; tone: "violet" | "blue" | "green" }> = {
  draft: { label: "Draft", tone: "violet" },
  approved: { label: "Approved", tone: "blue" },
  paid: { label: "Paid", tone: "green" },
};

export const PAY_TYPE_LABEL: Record<string, string> = { monthly: "Monthly salary", daily: "Daily wage" };
export const PAY_METHOD_LABEL: Record<string, string> = { cash: "Cash", upi: "UPI", bank_transfer: "Bank transfer", cheque: "Cheque" };

export type LeaveType = { id: string; code: string; name: string; is_paid: boolean; yearly_days: number | null; carry_forward: number; half_day: boolean; is_active: boolean; sort_order: number };
export type LeaveBalance = {
  leave_type_id: string; code: string; name: string; is_paid: boolean; yearly_days: number | null;
  entitled: number | null; carried: number | null; adjusted: number | null; taken: number; pending: number; balance: number | null; available: number | null;
};
export type LeaveRow = {
  id: string; employee_id: string; leave_type_id: string; from_date: string; to_date: string; half_day: boolean; days: number;
  reason: string | null; status: string; applied_at: string; decided_at: string | null; decision_note: string | null;
};
export type Employee = {
  id: string; emp_code: string; full_name: string; user_id: string | null; designation: string | null; department: string | null;
  mobile: string | null; join_date: string; exit_date: string | null; weekly_offs: number[]; incentive: boolean; pay_mode: string | null; notes: string | null;
};
export type DayKind = "not_employed" | "holiday" | "weekly_off" | "leave" | "half_leave" | "absent" | "half_day" | "work";
export type DayRow = { day: string; kind: DayKind; holiday: string | null; leave_id: string | null; leave_code: string | null; worked: number; paid_leave: number; unpaid_leave: number; absent: number };

// The financial year a date falls in, as the database writes it: "26-27".
export function fyOf(isoDate: string) {
  const y = Number(isoDate.slice(0, 4));
  const m = Number(isoDate.slice(5, 7));
  const start = m >= 4 ? y : y - 1;
  return `${String(start % 100).padStart(2, "0")}-${String((start + 1) % 100).padStart(2, "0")}`;
}
export function fyStart(fy: string) {
  return `20${fy.slice(0, 2)}-04-01`;
}
export function fyEnd(fy: string) {
  return `20${fy.slice(3, 5)}-03-31`;
}
export function fyLabel(fy: string) {
  return `FY 20${fy.slice(0, 2)}–${fy.slice(3, 5)}`;
}
export function shiftFy(fy: string, by: number) {
  const a = Number(fy.slice(0, 2)) + by;
  return `${String(a).padStart(2, "0")}-${String(a + 1).padStart(2, "0")}`;
}
export function fyParam(v: string | undefined, today: string) {
  return v && /^\d{2}-\d{2}$/.test(v) && Number(v.slice(3)) === (Number(v.slice(0, 2)) + 1) % 100 ? v : fyOf(today);
}

// "12" / "1.5" / "No limit"
export function days(n: number | string | null | undefined) {
  if (n === null || n === undefined) return "No limit";
  const v = Number(n);
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export function leaveDates(from: string, to: string, half: boolean) {
  const f = new Date(from + "T00:00:00");
  const t = new Date(to + "T00:00:00");
  const d = (x: Date, year = false) => x.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });
  if (from === to) return `${d(f, true)}${half ? " (half day)" : ""}`;
  return `${d(f, f.getFullYear() !== t.getFullYear())} – ${d(t, true)}`;
}

export function weeklyOffText(offs: number[]) {
  if (!offs.length) return "No weekly off";
  return offs.slice().sort().map((d) => WEEKDAYS[d]).join(", ");
}

// Day letters on the attendance grid, and what each means.
export const DAY_CELL: Record<DayKind, { short: string; label: string; cls: string }> = {
  work: { short: "P", label: "Present", cls: "bg-emerald-50 text-emerald-800" },
  absent: { short: "A", label: "Absent (unpaid)", cls: "bg-red-100 text-red-800 font-semibold" },
  half_day: { short: "½", label: "Half day (half unpaid)", cls: "bg-amber-100 text-amber-900 font-semibold" },
  leave: { short: "L", label: "On leave", cls: "bg-blue-100 text-blue-800 font-semibold" },
  half_leave: { short: "½L", label: "Half day leave", cls: "bg-blue-50 text-blue-800" },
  weekly_off: { short: "WO", label: "Weekly off", cls: "bg-slate-100 text-slate-500" },
  holiday: { short: "H", label: "Holiday", cls: "bg-violet-50 text-violet-800" },
  not_employed: { short: "", label: "Not working here", cls: "bg-transparent text-slate-300" },
};
