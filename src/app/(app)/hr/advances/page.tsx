import Link from "next/link";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { date, inr } from "@/lib/format";
import { PAY_METHOD_LABEL } from "@/lib/hr";
import { Badge, Card } from "@/components/ui";
import { AdvanceForm } from "./advance-form";

export const metadata: Metadata = { title: "Salary advances" };

export default async function AdvancesPage({ searchParams }: { searchParams: Promise<{ employee?: string }> }) {
  await requireRole("super_admin");
  const want = (await searchParams).employee;
  const today = todayIST();
  const supabase = await createClient();
  const [{ data: list }, { data: emps }] = await Promise.all([
    supabase.from("hr_advance_list").select("*").order("given_on", { ascending: false }).limit(300),
    supabase.from("hr_employees").select("id, full_name, emp_code").or(`exit_date.is.null,exit_date.gte.${today}`).order("full_name"),
  ]);
  const rows = (list ?? []) as { id: string; employee_id: string; full_name: string; emp_code: string; given_on: string; amount: number; monthly_recovery: number; method: string; reference: string | null; note: string | null; recovered: number; outstanding: number }[];
  const owed = rows.reduce((t, r) => t + Number(r.outstanding), 0);
  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
      <div>
        {owed > 0 && <p className="mb-3 text-sm text-text-2"><b className="tabular text-text">{inr(owed, { decimals: false })}</b> still to recover. Each payslip takes the monthly recovery until an advance is cleared.</p>}
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
              <tr><th className="px-4 py-2.5">Employee</th><th className="px-3 py-2.5">Given</th><th className="px-3 py-2.5 text-right">Advance</th><th className="px-3 py-2.5 text-right">A month</th><th className="px-3 py-2.5 text-right">Recovered</th><th className="px-4 py-2.5 text-right">Left</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 && <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">No salary advances given.</td></tr>}
              {rows.map((a) => (
                <tr key={a.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><Link href={`/hr/employees/${a.employee_id}`} className="font-semibold hover:underline">{a.full_name}</Link><span className="block text-xs text-slate-500">{a.emp_code}</span></td>
                  <td className="tabular px-3 py-2.5">{date(a.given_on)}<span className="block text-xs text-slate-500">{PAY_METHOD_LABEL[a.method] ?? a.method}{a.reference ? ` · ${a.reference}` : ""}{a.note ? ` · ${a.note}` : ""}</span></td>
                  <td className="tabular px-3 py-2.5 text-right">{inr(a.amount, { decimals: false })}</td>
                  <td className="tabular px-3 py-2.5 text-right">{inr(a.monthly_recovery, { decimals: false })}</td>
                  <td className="tabular px-3 py-2.5 text-right">{inr(a.recovered, { decimals: false })}</td>
                  <td className="tabular px-4 py-2.5 text-right font-semibold">{Number(a.outstanding) > 0 ? inr(a.outstanding, { decimals: false }) : <Badge tone="green">Cleared</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
      <AdvanceForm employees={(emps ?? []).map((e) => ({ id: e.id as string, name: `${e.full_name} · ${e.emp_code}` }))} today={today} preselect={want} />
    </div>
  );
}
