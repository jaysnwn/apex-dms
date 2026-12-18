import Link from "next/link";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { inr } from "@/lib/format";
import { monthLabel, shiftMonth } from "@/lib/incentive";
import { RUN_STATUS } from "@/lib/hr";
import { Badge, Card } from "@/components/ui";

export const metadata: Metadata = { title: "Payroll" };

// One row a month: the last twelve months and any older month that has a payroll.
export default async function PayrollPage() {
  await requireRole("super_admin");
  const today = todayIST();
  const thisMonth = today.slice(0, 8) + "01";
  const supabase = await createClient();
  const [{ data: runs }, { data: slips }] = await Promise.all([
    supabase.from("hr_payroll_runs").select("id, month, status, approved_at").order("month", { ascending: false }),
    supabase.from("hr_payslips").select("run_id, net_pay, paid_at"),
  ]);
  const sum = new Map<string, { n: number; net: number; unpaid: number }>();
  for (const s of slips ?? []) {
    const x = sum.get(s.run_id as string) ?? { n: 0, net: 0, unpaid: 0 };
    x.n += 1; x.net += Number(s.net_pay); if (!s.paid_at) x.unpaid += Number(s.net_pay);
    sum.set(s.run_id as string, x);
  }
  const byMonth = new Map((runs ?? []).map((r) => [r.month as string, r]));
  const months = new Set<string>();
  for (let i = 0; i < 12; i++) months.add(shiftMonth(thisMonth, -i));
  for (const r of runs ?? []) months.add(r.month as string);
  const list = [...months].sort().reverse();
  return (
    <>
      <p className="mb-4 text-sm text-text-2">
        Prepare a month to see every payslip; change it as often as needed while it is a draft. Approving locks the month&apos;s leave and attendance.
        Then pay each payslip; a salesman&apos;s approved incentive is paid with his salary.
      </p>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Month</th><th className="px-3 py-2.5 text-right">Payslips</th><th className="px-3 py-2.5 text-right">Net pay</th><th className="px-3 py-2.5 text-right">Still to pay</th><th className="px-4 py-2.5">Status</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {list.map((m) => {
              const r = byMonth.get(m);
              const s = r ? sum.get(r.id as string) : undefined;
              const st = r ? RUN_STATUS[r.status as string] : null;
              return (
                <tr key={m} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><Link href={`/hr/payroll/${m.slice(0, 7)}`} className="font-semibold hover:underline">{monthLabel(m)}</Link>{m === thisMonth && <span className="ml-2 text-xs text-slate-500">this month</span>}</td>
                  <td className="tabular px-3 py-2.5 text-right">{s?.n ?? "—"}</td>
                  <td className="tabular px-3 py-2.5 text-right font-semibold">{s ? inr(s.net, { decimals: false }) : "—"}</td>
                  <td className="tabular px-3 py-2.5 text-right">{s && r?.status !== "draft" ? (s.unpaid > 0 ? inr(s.unpaid, { decimals: false }) : "—") : "—"}</td>
                  <td className="px-4 py-2.5">{st ? <Badge tone={st.tone}>{st.label}</Badge> : <span className="text-slate-400">Not prepared</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
