import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { LeaveBalance, LeaveRow } from "@/lib/hr";
import type { LeaveListRow } from "./leave-parts";

export async function leaveTypes(supabase: SupabaseClient, activeOnly = true) {
  let q = supabase.from("hr_leave_types").select("id, code, name, is_paid, yearly_days, carry_forward, half_day, is_active, sort_order").order("sort_order").order("name");
  if (activeOnly) q = q.eq("is_active", true);
  const { data } = await q;
  return (data ?? []) as { id: string; code: string; name: string; is_paid: boolean; yearly_days: number | null; carry_forward: number; half_day: boolean; is_active: boolean; sort_order: number }[];
}

export async function balancesFor(supabase: SupabaseClient, employeeId: string, fy: string) {
  const { data } = await supabase.rpc("hr_leave_balances", { p_employee: employeeId, p_fy: fy });
  return (data ?? []) as LeaveBalance[];
}

// Leave rows with the type's name (and the employee's, for the office lists).
export async function withNames(supabase: SupabaseClient, rows: LeaveRow[]): Promise<LeaveListRow[]> {
  const types = await leaveTypes(supabase, false);
  const ids = [...new Set(rows.map((r) => r.employee_id))];
  const { data: emps } = ids.length ? await supabase.from("hr_employees").select("id, full_name, emp_code").in("id", ids) : { data: [] };
  const t = new Map(types.map((x) => [x.id, x]));
  const e = new Map((emps ?? []).map((x) => [x.id as string, x]));
  return rows.map((r) => ({
    ...r, type_name: t.get(r.leave_type_id)?.name ?? "Leave", type_paid: t.get(r.leave_type_id)?.is_paid ?? true,
    employee_name: e.get(r.employee_id)?.full_name as string | undefined, employee_code: e.get(r.employee_id)?.emp_code as string | undefined,
  }));
}

export const LEAVE_COLS = "id, employee_id, leave_type_id, from_date, to_date, half_day, days, reason, status, applied_at, decided_at, decision_note";
