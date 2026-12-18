import Link from "next/link";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { inr } from "@/lib/format";
import { monthLabel } from "@/lib/incentive";
import { fyLabel, fyOf, fyStart, fyEnd, type LeaveRow } from "@/lib/hr";
import { Alert, Badge, Card } from "@/components/ui";
import { BalanceTable, LeaveTable } from "../leave-parts";
import { LeaveForm } from "../leave-form";
import { LEAVE_COLS, balancesFor, leaveTypes, withNames } from "../data";

export const metadata: Metadata = { title: "My leave & pay" };

// Everyone's own HR page: leave balance, apply, own requests, own payslips.
export default async function MyHrPage() {
  await requireRole();
  const today = todayIST();
  const fy = fyOf(today);
  const supabase = await createClient();
  const { data: me } = await supabase.rpc("hr_my_employee_id");
  if (!me) return <Alert tone="amber">You are not on the employee list of this business yet. Ask the office to add you in HR → Employees and link your login.</Alert>;
  const [balances, types, { data: leaves }, { data: slips }] = await Promise.all([
    balancesFor(supabase, me as string, fy),
    leaveTypes(supabase),
    supabase.from("hr_leaves").select(LEAVE_COLS).eq("employee_id", me as string).gte("to_date", fyStart(fy)).lte("from_date", fyEnd(fy)).order("from_date", { ascending: false }),
    supabase.from("hr_payslips").select("id, month, net_pay, paid_at").eq("employee_id", me as string).order("month", { ascending: false }).limit(12),
  ]);
  const rows = await withNames(supabase, (leaves ?? []) as LeaveRow[]);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="space-y-6">
        <section>
          <h2 className="mb-3 text-lg font-semibold">Leave balance · {fyLabel(fy)}</h2>
          <Card className="p-4"><BalanceTable balances={balances} /></Card>
        </section>
        <section>
          <h2 className="mb-3 text-lg font-semibold">My leave</h2>
          <LeaveTable rows={rows} mode="self" empty="No leave this year." />
        </section>
        <section>
          <h2 className="mb-3 text-lg font-semibold">My payslips</h2>
          <Card>
            {(slips ?? []).length === 0 ? <p className="p-4 text-sm text-text-2">Your payslip shows here once the month&apos;s payroll is approved.</p> : (
              <ul className="divide-y divide-slate-100 text-sm">
                {((slips ?? []) as { id: string; month: string; net_pay: number; paid_at: string | null }[]).map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                    <Link href={`/hr/me/payslips/${s.id}`} className="font-medium hover:underline">{monthLabel(s.month)}</Link>
                    <span className="flex items-center gap-2"><span className="tabular font-semibold">{inr(s.net_pay, { decimals: false })}</span>{s.paid_at ? <Badge tone="green">Paid</Badge> : <Badge tone="amber">To be paid</Badge>}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
      </div>
      <Card className="self-start p-5">
        <h2 className="mb-4 font-semibold">Apply for leave</h2>
        {types.length ? <LeaveForm types={types} balances={balances} today={today} /> : <p className="text-sm text-text-2">Leave types are not set up yet.</p>}
      </Card>
    </div>
  );
}
