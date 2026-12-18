import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { Alert, Card } from "@/components/ui";
import { LeaveForm } from "../../leave-form";
import { leaveTypes } from "../../data";

export const metadata: Metadata = { title: "Enter leave" };

// The office enters leave for anyone (approved at once): a phone call, a sick day.
export default async function NewLeavePage({ searchParams }: { searchParams: Promise<{ employee?: string }> }) {
  await requireRole("super_admin", "manager");
  const want = (await searchParams).employee;
  const today = todayIST();
  const supabase = await createClient();
  const [types, { data: emps }] = await Promise.all([
    leaveTypes(supabase),
    supabase.from("hr_employees").select("id, full_name, emp_code").or(`exit_date.is.null,exit_date.gte.${today}`).order("full_name"),
  ]);
  const employees = (emps ?? []).map((e) => ({ id: e.id as string, name: `${e.full_name} · ${e.emp_code}` }));
  if (want) employees.sort((a, b) => (a.id === want ? -1 : b.id === want ? 1 : 0));
  return (
    <Card className="max-w-xl p-5">
      {employees.length === 0 ? <Alert tone="amber">Add employees first (HR → Employees).</Alert>
        : types.length === 0 ? <Alert tone="amber">Set up the leave types first (Leave types, top right).</Alert>
        : <LeaveForm types={types} employees={employees} today={today} office onDone="/hr/leave?view=all" />}
    </Card>
  );
}
