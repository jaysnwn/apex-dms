import Link from "next/link";
import type { Metadata } from "next";
import { ChevronRight } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { inr } from "@/lib/format";
import { monthLabel } from "@/lib/incentive";
import { LEAVE_STATUS, days, fyLabel, fyOf, fyStart, fyEnd, leaveDates, type LeaveRow } from "@/lib/hr";
import { Badge } from "@/components/ui";
import { LeaveForm } from "@/app/(app)/hr/leave-form";
import { LeaveButtons } from "@/app/(app)/hr/leave-buttons";
import { LEAVE_COLS, balancesFor, leaveTypes, withNames } from "@/app/(app)/hr/data";

export const metadata: Metadata = { title: "Leave & salary" };

// The salesman's own leave and payslips, in the phone app.
export default async function MyLeavePage() {
  await requireRole("salesman", "manager", "super_admin");
  const today = todayIST();
  const fy = fyOf(today);
  const supabase = await createClient();
  const { data: me } = await supabase.rpc("hr_my_employee_id");
  if (!me) {
    return <p className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">You are not on the employee list yet. Ask the office to add you in HR and link your login.</p>;
  }
  const [balances, types, { data: leaves }, { data: slips }] = await Promise.all([
    balancesFor(supabase, me as string, fy),
    leaveTypes(supabase),
    supabase.from("hr_leaves").select(LEAVE_COLS).eq("employee_id", me as string).gte("to_date", fyStart(fy)).lte("from_date", fyEnd(fy)).order("from_date", { ascending: false }).limit(30),
    supabase.from("hr_payslips").select("id, month, net_pay, paid_at").eq("employee_id", me as string).order("month", { ascending: false }).limit(6),
  ]);
  const rows = await withNames(supabase, (leaves ?? []) as LeaveRow[]);
  const box = "rounded-2xl bg-surface p-4 shadow-sm ring-1 ring-slate-200/70";
  return (
    <div className="space-y-4">
      <section className={box}>
        <h2 className="mb-3 font-semibold">Leave left · {fyLabel(fy)}</h2>
        <div className="grid grid-cols-2 gap-2">
          {balances.map((b) => (
            <div key={b.leave_type_id} className="rounded-xl bg-sunken p-3">
              <div className="text-xs text-text-2">{b.name}</div>
              <div className="tabular text-2xl font-bold">{b.yearly_days === null ? "—" : days(b.available)}</div>
              <div className="text-[11px] text-text-2">{b.yearly_days === null ? `${days(b.taken)} taken` : `of ${days(Number(b.entitled) + Number(b.carried) + Number(b.adjusted))} · ${days(b.taken)} taken`}</div>
            </div>
          ))}
        </div>
      </section>

      <section className={box}>
        <h2 className="mb-3 font-semibold">Apply for leave</h2>
        {types.length ? <LeaveForm types={types} balances={balances} today={today} /> : <p className="text-sm text-text-2">Leave types are not set up yet.</p>}
      </section>

      <section className={box}>
        <h2 className="mb-2 font-semibold">My leave</h2>
        {rows.length === 0 ? <p className="text-sm text-text-2">No leave this year.</p> : (
          <ul className="divide-y divide-slate-100">
            {rows.map((l) => {
              const st = LEAVE_STATUS[l.status] ?? LEAVE_STATUS.pending;
              return (
                <li key={l.id} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="font-medium">{leaveDates(l.from_date, l.to_date, l.half_day)}</div>
                    <div className="text-xs text-text-2">{l.type_name} · {days(l.days)} day{Number(l.days) === 1 ? "" : "s"}{l.decision_note ? ` · ${l.decision_note}` : ""}</div>
                  </div>
                  <div className="flex flex-col items-end gap-1"><Badge tone={st.tone}>{st.label}</Badge><LeaveButtons id={l.id} status={l.status} mode="self" /></div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className={box}>
        <h2 className="mb-2 font-semibold">My salary</h2>
        {(slips ?? []).length === 0 ? <p className="text-sm text-text-2">Your payslip shows here once the month&apos;s payroll is approved.</p> : (
          <ul className="divide-y divide-slate-100">
            {((slips ?? []) as { id: string; month: string; net_pay: number; paid_at: string | null }[]).map((s) => (
              <li key={s.id}>
                <Link href={`/m/leave/payslip/${s.id}`} className="flex items-center gap-3 py-3 active:bg-slate-50">
                  <span className="flex-1 font-medium">{monthLabel(s.month)}</span>
                  <span className="tabular font-semibold">{inr(s.net_pay, { decimals: false })}</span>
                  {s.paid_at ? <Badge tone="green">Paid</Badge> : <Badge tone="amber">To be paid</Badge>}
                  <ChevronRight className="size-5 text-slate-300" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
