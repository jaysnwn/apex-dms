import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { date, inr } from "@/lib/format";
import { monthLabel, shiftMonth } from "@/lib/incentive";
import { PAY_METHOD_LABEL, RUN_STATUS, days } from "@/lib/hr";
import { Alert, Badge, Card, cn } from "@/components/ui";
import { PayButton, PayrollButtons } from "../payroll-buttons";

export const metadata: Metadata = { title: "Payroll" };

type Slip = {
  id: string; employee_id: string; pay_type: string; rate: number; days_in_month: number; payable_days: number; unpaid_leave_days: number; absent_days: number;
  not_employed_days: number; base_pay: number; earnings: number; deductions: number; net_pay: number; paid_at: string | null; paid_on: string | null; paid_method: string | null; paid_reference: string | null;
};

export default async function PayrollMonthPage({ params }: { params: Promise<{ month: string }> }) {
  await requireRole("super_admin");
  const { month: m } = await params;
  if (!/^\d{4}-\d{2}$/.test(m)) notFound();
  const month = `${m}-01`;
  const today = todayIST();
  const thisMonth = today.slice(0, 8) + "01";
  if (month > thisMonth) notFound();
  const monthEnd = new Date(new Date(shiftMonth(month, 1) + "T00:00:00Z").getTime() - 86400000).toISOString().slice(0, 10);
  const supabase = await createClient();
  // Always up to date: a month still open (this month, or any draft) is worked out
  // again every time the page opens — salary, leave, attendance and the incentive
  // as it stands now. An approved or paid month is never touched.
  const { data: before } = await supabase.from("hr_payroll_runs").select("status").eq("month", month).maybeSingle();
  let liveError: string | null = null;
  if (before ? before.status === "draft" : month === thisMonth) {
    const { error } = await supabase.rpc("payroll_calculate", { p_month: month });
    if (error) liveError = error.message;
  }
  const { data: run } = await supabase.from("hr_payroll_runs").select("*").eq("month", month).maybeSingle();
  const { data: slipData } = run ? await supabase.from("hr_payslips").select("*").eq("run_id", run.id) : { data: [] };
  const slips = (slipData ?? []) as unknown as Slip[];
  const ids = slips.map((s) => s.employee_id);
  const [{ data: emps }, { data: lines }, { count: waiting }] = await Promise.all([
    ids.length ? supabase.from("hr_employees").select("id, full_name, emp_code, designation, pay_mode").in("id", ids) : Promise.resolve({ data: [] }),
    slips.length ? supabase.from("hr_payslip_lines").select("payslip_id, kind, source, amount, incentive_payout_id").in("payslip_id", slips.map((s) => s.id)) : Promise.resolve({ data: [] }),
    supabase.from("hr_leaves").select("id", { count: "exact", head: true }).eq("status", "pending").lte("from_date", monthEnd).gte("to_date", month),
  ]);
  const emp = new Map((emps ?? []).map((e) => [e.id as string, e]));
  const inc = new Map<string, number>();
  const estimate = new Set<string>();   // payslips whose incentive is still worked out live
  for (const l of (lines ?? []) as { payslip_id: string; source: string; amount: number; incentive_payout_id: string | null }[]) {
    if (l.source !== "incentive") continue;
    inc.set(l.payslip_id, (inc.get(l.payslip_id) ?? 0) + Number(l.amount));
    if (!l.incentive_payout_id) estimate.add(l.payslip_id);
  }
  slips.sort((a, b) => String(emp.get(a.employee_id)?.full_name ?? "").localeCompare(String(emp.get(b.employee_id)?.full_name ?? "")));
  const status = (run?.status as string | undefined) ?? null;
  const st = status ? RUN_STATUS[status] : null;
  const total = slips.reduce((t, s) => t + Number(s.net_pay), 0);
  const unpaid = slips.filter((s) => !s.paid_at).reduce((t, s) => t + Number(s.net_pay), 0);
  const skipped = ((run?.skipped ?? []) as { employee_id: string; name: string; reason: string }[]);
  const monthOver = today >= monthEnd;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={`/hr/payroll/${shiftMonth(month, -1).slice(0, 7)}`} className="grid size-9 place-items-center rounded-lg border border-slate-300 bg-surface hover:bg-slate-50" aria-label="Previous month"><ChevronLeft className="size-4" /></Link>
          <span className="min-w-40 text-center text-lg font-semibold">{monthLabel(month)}</span>
          {month < thisMonth ? <Link href={`/hr/payroll/${shiftMonth(month, 1).slice(0, 7)}`} className="grid size-9 place-items-center rounded-lg border border-slate-300 bg-surface hover:bg-slate-50" aria-label="Next month"><ChevronRight className="size-4" /></Link> : <span className="size-9" />}
          {st && <Badge tone={st.tone}>{st.label}</Badge>}
        </div>
        <PayrollButtons month={month} status={status} hasRun={slips.length > 0} monthOver={monthOver} />
      </div>

      {status === "draft" && (waiting ?? 0) > 0 && <div className="mb-3"><Alert tone="amber">{waiting} leave request{waiting === 1 ? "" : "s"} in this month still waiting. <Link href="/hr/leave" className="underline">Approve or reject them</Link> before approving payroll.</Alert></div>}
      {liveError && <div className="mb-3"><Alert>Could not work out the latest figures: {liveError}</Alert></div>}
      {status === "draft" && !liveError && (
        <p className="mb-3 text-xs text-text-2">
          Live: worked out just now ({new Date(String(run?.calculated_at ?? new Date().toISOString())).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}).
          Open the page again to see new sales, payments, leave and attendance.
        </p>
      )}
      {status === "draft" && !monthOver && <div className="mb-3"><Alert tone="blue">The month is not over: this is a preview. Approve it on {date(monthEnd)} or later.</Alert></div>}
      {skipped.length > 0 && (
        <div className="mb-3"><Alert tone="amber">Left out: {skipped.map((s, i) => <span key={s.employee_id}>{i > 0 && ", "}<Link href={`/hr/employees/${s.employee_id}`} className="underline">{s.name}</Link></span>)} — no salary entered for this month.</Alert></div>
      )}
      {slips.length > 0 && (
        <p className="mb-3 text-sm text-text-2"><b className="text-text">{slips.length}</b> payslip{slips.length === 1 ? "" : "s"} · net pay <b className="tabular text-text">{inr(total, { decimals: false })}</b>{status !== "draft" && unpaid > 0 && <> · <b className="tabular text-text">{inr(unpaid, { decimals: false })}</b> still to pay</>}. Open a name to see the payslip{status === "draft" ? " and add a bonus, tax or other line" : ""}.</p>
      )}

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr>
              <th className="px-4 py-2.5">Employee</th><th className="px-3 py-2.5 text-right">Rate</th><th className="px-3 py-2.5 text-right">Paid days</th>
              <th className="px-3 py-2.5 text-right">Salary</th><th className="px-3 py-2.5 text-right">Incentive</th><th className="px-3 py-2.5 text-right">Other +</th>
              <th className="px-3 py-2.5 text-right">Deductions</th><th className="px-3 py-2.5 text-right">Net pay</th><th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {slips.length === 0 && <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-500">{run ? "No payslips: nobody with a salary worked this month." : `Payroll for ${monthLabel(month)} is not prepared yet.`}</td></tr>}
            {slips.map((s) => {
              const e = emp.get(s.employee_id);
              const incentive = inc.get(s.id) ?? 0;
              const other = Number(s.earnings) - Number(s.base_pay) - incentive;
              const cut = Number(s.unpaid_leave_days) + Number(s.absent_days);
              return (
                <tr key={s.id} className="align-top hover:bg-slate-50">
                  <td className="px-4 py-2.5"><Link href={`/hr/payroll/${m}/${s.employee_id}`} className="font-semibold hover:underline">{e?.full_name ?? "—"}</Link><span className="block text-xs text-slate-500">{e?.emp_code}{e?.designation ? ` · ${e.designation}` : ""}</span></td>
                  <td className="tabular px-3 py-2.5 text-right">{inr(s.rate, { decimals: false })}<span className="block text-xs text-slate-500">{s.pay_type === "daily" ? "a day" : "a month"}</span></td>
                  <td className="tabular px-3 py-2.5 text-right">{days(s.payable_days)}{s.pay_type === "monthly" && <span className="block text-xs text-slate-500">of {s.days_in_month}</span>}{cut > 0 && <span className={cn("block text-xs", "text-red-700")}>{days(cut)} unpaid</span>}</td>
                  <td className="tabular px-3 py-2.5 text-right">{inr(s.base_pay, { decimals: false })}</td>
                  <td className="tabular px-3 py-2.5 text-right">{inc.has(s.id) ? inr(incentive, { decimals: false }) : "—"}{estimate.has(s.id) && <span className="block text-xs text-amber-700">estimate</span>}</td>
                  <td className="tabular px-3 py-2.5 text-right">{other > 0 ? inr(other, { decimals: false }) : "—"}</td>
                  <td className="tabular px-3 py-2.5 text-right">{Number(s.deductions) > 0 ? inr(s.deductions, { decimals: false }) : "—"}</td>
                  <td className="tabular px-3 py-2.5 text-right text-base font-bold">{inr(s.net_pay, { decimals: false })}</td>
                  <td className="px-4 py-2.5 text-right">
                    {s.paid_at ? <span className="text-xs"><Badge tone="green">Paid</Badge><span className="mt-1 block text-slate-500">{PAY_METHOD_LABEL[s.paid_method ?? ""] ?? ""}{s.paid_reference ? ` · ${s.paid_reference}` : ""} · {date(s.paid_on)}</span></span>
                      : status === "draft" ? null
                      : Number(s.net_pay) > 0 ? <PayButton payslipId={s.id} name={String(e?.full_name ?? "")} amount={Number(s.net_pay)} mode={(e?.pay_mode as string | null) ?? null} today={today} month={month} /> : <span className="text-xs text-slate-500">Nothing to pay</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <p className="mt-3 text-xs text-slate-500">
        Monthly salary: salary ÷ days in the month × paid days (weekly offs, holidays and paid leave are paid; unpaid leave and absences are not).
        Daily wage: days worked + paid leave + holidays. Advances are recovered from the payslip each month.
        A salesman&apos;s incentive for the month is an estimate until the payroll is approved; approving fixes it in Routes → Incentives.
      </p>
    </>
  );
}
