import Link from "next/link";
import type { Metadata } from "next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { monthLabel, monthParam, shiftMonth } from "@/lib/incentive";
import { Alert, Badge } from "@/components/ui";
import type { DayRow } from "@/lib/hr";
import { AttendanceGrid } from "./attendance-grid";

export const metadata: Metadata = { title: "Attendance" };

// One month, one row per employee. Only absences and half days are marked; every
// other working day counts as present. Leave, holidays and weekly offs fill themselves.
export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  await requireRole("super_admin", "manager");
  const today = todayIST();
  const month = monthParam((await searchParams).month, today);
  const to = shiftMonth(month, 1).slice(0, 8) + "01";
  const last = new Date(new Date(to + "T00:00:00Z").getTime() - 86400000).toISOString().slice(0, 10);
  const thisMonth = today.slice(0, 8) + "01";
  const supabase = await createClient();
  const [{ data: emps }, { data: locked }] = await Promise.all([
    supabase.from("hr_employees").select("id, full_name, emp_code").lte("join_date", last).or(`exit_date.is.null,exit_date.gte.${month}`).order("full_name"),
    supabase.rpc("hr_month_locked", { p_day: month }),
  ]);
  const rows = await Promise.all((emps ?? []).map(async (e) => {
    const { data } = await supabase.rpc("hr_days", { p_employee: e.id as string, p_from: month, p_to: last });
    return { id: e.id as string, name: e.full_name as string, code: e.emp_code as string, days: (data ?? []) as DayRow[] };
  }));
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={`/hr/attendance?month=${shiftMonth(month, -1).slice(0, 7)}`} className="grid size-9 place-items-center rounded-lg border border-slate-300 bg-surface hover:bg-slate-50" aria-label="Previous month"><ChevronLeft className="size-4" /></Link>
        <span className="min-w-40 text-center text-lg font-semibold">{monthLabel(month)}</span>
        {month < thisMonth ? <Link href={`/hr/attendance?month=${shiftMonth(month, 1).slice(0, 7)}`} className="grid size-9 place-items-center rounded-lg border border-slate-300 bg-surface hover:bg-slate-50" aria-label="Next month"><ChevronRight className="size-4" /></Link> : <span className="size-9" />}
        {locked && <Badge tone="blue">Payroll approved · locked</Badge>}
      </div>
      {rows.length === 0 ? <Alert tone="amber">No employees in {monthLabel(month)}. Add them in HR → Employees.</Alert>
        : <AttendanceGrid rows={rows} today={today} locked={!!locked} />}
    </>
  );
}
