import Link from "next/link";
import type { Metadata } from "next";
import { UserPlus } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { date, inr } from "@/lib/format";
import { weeklyOffText, type Employee } from "@/lib/hr";
import { Badge, Card, cn } from "@/components/ui";
import { Chip, LinkButton } from "@/components/chip";
import { hrAccess } from "../access";

export const metadata: Metadata = { title: "Employees" };

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager");
  const { payroll } = hrAccess(profile.role);
  const show = (await searchParams).show === "left" ? "left" : "working";
  const today = todayIST();
  const supabase = await createClient();
  let q = supabase.from("hr_employees").select("*").order("full_name");
  q = show === "left" ? q.lt("exit_date", today) : q.or(`exit_date.is.null,exit_date.gte.${today}`);
  const [{ data }, { data: salaries }, { data: people }] = await Promise.all([
    q,
    payroll ? supabase.from("hr_salaries").select("employee_id, effective_from, pay_type, amount").lte("effective_from", today).order("effective_from", { ascending: false }) : Promise.resolve({ data: [] }),
    supabase.from("tenant_people").select("id, role"),
  ]);
  const rows = (data ?? []) as unknown as Employee[];
  const pay = new Map<string, { pay_type: string; amount: number }>();
  for (const s of (salaries ?? []) as { employee_id: string; pay_type: string; amount: number }[]) if (!pay.has(s.employee_id)) pay.set(s.employee_id, s);
  const role = new Map((people ?? []).map((p) => [p.id as string, p.role as string]));

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <Chip href="/hr/employees" active={show === "working"}>Working</Chip>
          <Chip href="/hr/employees?show=left" active={show === "left"}>Left</Chip>
        </div>
        <LinkButton href="/hr/employees/new" variant="primary"><UserPlus className="size-4" aria-hidden /> Add employee</LinkButton>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr>
              <th className="px-4 py-2.5">Employee</th><th className="px-3 py-2.5">Designation</th><th className="px-3 py-2.5">Joined</th>
              <th className="px-3 py-2.5">Weekly off</th><th className="px-3 py-2.5">Login</th>
              {payroll && <th className="px-4 py-2.5 text-right">Salary</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                {show === "left" ? "Nobody has left." : <>No employees yet. <Link href="/hr/employees/new" className="text-accent-700 hover:underline">Add the first one</Link>.</>}
              </td></tr>
            )}
            {rows.map((e) => {
              const s = pay.get(e.id);
              return (
                <tr key={e.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <Link href={`/hr/employees/${e.id}`} className="font-semibold hover:underline">{e.full_name}</Link>
                    <span className="block text-xs text-slate-500">{e.emp_code}{e.mobile ? ` · ${e.mobile}` : ""}</span>
                  </td>
                  <td className="px-3 py-2.5">{e.designation ?? "—"}{e.department && <span className="block text-xs text-slate-500">{e.department}</span>}</td>
                  <td className="tabular px-3 py-2.5">{date(e.join_date)}{e.exit_date && <span className="block text-xs text-slate-500">left {date(e.exit_date)}</span>}</td>
                  <td className="px-3 py-2.5 text-xs">{weeklyOffText(e.weekly_offs)}</td>
                  <td className="px-3 py-2.5">
                    {e.user_id ? <Badge tone="blue" icon={false}>{role.get(e.user_id) === "salesman" ? "Salesman" : "Login"}</Badge> : <span className="text-slate-400">—</span>}
                    {e.incentive && <> <Badge tone="violet" icon={false}>+ incentive</Badge></>}
                  </td>
                  {payroll && (
                    <td className={cn("tabular px-4 py-2.5 text-right", !s && "text-amber-700")}>
                      {s ? <>{inr(s.amount, { decimals: false })}<span className="block text-xs text-slate-500">{s.pay_type === "daily" ? "a day" : "a month"}</span></> : "Not entered"}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
