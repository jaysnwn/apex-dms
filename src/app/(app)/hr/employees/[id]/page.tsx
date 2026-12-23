import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChevronLeft, ChevronRight, Pencil } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { date, inr } from "@/lib/format";
import { monthLabel, shiftMonth } from "@/lib/incentive";
import { RUN_STATUS, fyLabel, fyParam, shiftFy, fyStart, fyEnd, weeklyOffText, type Employee, type LeaveRow } from "@/lib/hr";
import { ROLE_LABELS, type AppRole } from "@/lib/roles";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { LinkButton } from "@/components/chip";
import { hrAccess } from "../../access";
import { BalanceTable, LeaveTable } from "../../leave-parts";
import { LEAVE_COLS, balancesFor, withNames } from "../../data";
import { SalaryPanel } from "./salary-panel";
import { CommissionPanel } from "./commission-panel";
import { asCommission } from "../../commission-working";
import { AdjustLeave } from "./balance-panel";

export const metadata: Metadata = { title: "Employee" };

export default async function EmployeePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ fy?: string; new?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager");
  const { payroll } = hrAccess(profile.role);
  const { id } = await params;
  const sp = await searchParams;
  const today = todayIST();
  const fy = fyParam(sp.fy, today);
  const supabase = await createClient();
  const { data: row } = await supabase.from("hr_employees").select("*").eq("id", id).maybeSingle();
  if (!row) notFound();
  const e = row as unknown as Employee;
  const [balances, { data: leaves }, { data: person }, sal, adv, slips, comm, shops] = await Promise.all([
    balancesFor(supabase, e.id, fy),
    supabase.from("hr_leaves").select(LEAVE_COLS).eq("employee_id", e.id).gte("from_date", fyStart(fy)).lte("from_date", fyEnd(fy)).order("from_date", { ascending: false }),
    e.user_id ? supabase.from("tenant_people").select("full_name, role").eq("id", e.user_id).maybeSingle() : Promise.resolve({ data: null }),
    payroll ? supabase.from("hr_salaries").select("id, effective_from, pay_type, amount, note").eq("employee_id", e.id).order("effective_from", { ascending: false }) : Promise.resolve({ data: [] }),
    payroll ? supabase.from("hr_advance_list").select("id, given_on, amount, recovered, outstanding").eq("employee_id", e.id).order("given_on", { ascending: false }) : Promise.resolve({ data: [] }),
    payroll ? supabase.from("hr_payslips").select("id, month, net_pay, paid_at, run_id").eq("employee_id", e.id).order("month", { ascending: false }).limit(12) : Promise.resolve({ data: [] }),
    payroll ? supabase.from("hr_commissions").select("id, effective_from, rate_pct, max_days, exclude_retailers, note").eq("employee_id", e.id).order("effective_from", { ascending: false }) : Promise.resolve({ data: [] }),
    payroll ? supabase.from("retailers").select("id, shop_name").order("shop_name") : Promise.resolve({ data: [] }),
  ]);
  // Collection incentive so far this month, and last month, worked out now.
  const thisMonth = `${today.slice(0, 7)}-01`;
  const commMonths = (comm.data ?? []).length ? [thisMonth, shiftMonth(thisMonth, -1)] : [];
  const commFigures = await Promise.all(commMonths.map(async (mo) => {
    const { data } = await supabase.rpc("hr_commission_month", { p_employee: e.id, p_month: mo });
    return { month: mo, working: asCommission(data) };
  }));
  const leaveRows = await withNames(supabase, (leaves ?? []) as LeaveRow[]);
  const runIds = [...new Set(((slips.data ?? []) as { run_id: string }[]).map((s) => s.run_id))];
  const { data: runs } = runIds.length ? await supabase.from("hr_payroll_runs").select("id, status").in("id", runIds) : { data: [] };
  const runStatus = new Map((runs ?? []).map((r) => [r.id as string, r.status as string]));
  const left = e.exit_date && e.exit_date < today;

  return (
    <>
      <PageHeader
        title={e.full_name}
        description={[e.emp_code, e.designation, e.department].filter(Boolean).join(" · ")}
        actions={<LinkButton href={`/hr/employees/${e.id}/edit`}><Pencil className="size-4" aria-hidden /> Edit</LinkButton>}
      />
      {sp.new && payroll && <div className="mb-4"><Alert tone="blue">Employee added. Enter the salary below so payroll includes him.</Alert></div>}

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card className="p-5">
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-text-2">Joined</dt><dd className="font-medium">{date(e.join_date)}</dd></div>
              <div><dt className="text-xs text-text-2">Status</dt><dd>{left ? <Badge tone="slate">Left {date(e.exit_date)}</Badge> : e.exit_date ? <Badge tone="amber">Leaving {date(e.exit_date)}</Badge> : <Badge tone="green">Working</Badge>}</dd></div>
              <div><dt className="text-xs text-text-2">Weekly off</dt><dd className="font-medium">{weeklyOffText(e.weekly_offs)}</dd></div>
              <div><dt className="text-xs text-text-2">Mobile</dt><dd className="font-medium">{e.mobile ?? "—"}</dd></div>
              <div><dt className="text-xs text-text-2">DMS login</dt><dd className="font-medium">{person ? `${person.full_name} · ${ROLE_LABELS[person.role as AppRole] ?? person.role}` : "None"}</dd></div>
              <div><dt className="text-xs text-text-2">Incentive with salary</dt><dd className="font-medium">{e.incentive ? "Yes" : "No"}</dd></div>
            </dl>
            {e.notes && <p className="mt-3 text-sm text-text-2">{e.notes}</p>}
          </Card>

          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Leave</h2>
              <div className="flex items-center gap-2">
                <Link href={`/hr/employees/${e.id}?fy=${shiftFy(fy, -1)}`} className="grid size-9 place-items-center rounded-lg border border-slate-300 bg-surface hover:bg-slate-50" aria-label="Previous year"><ChevronLeft className="size-4" /></Link>
                <span className="min-w-28 text-center font-semibold">{fyLabel(fy)}</span>
                <Link href={`/hr/employees/${e.id}?fy=${shiftFy(fy, 1)}`} className="grid size-9 place-items-center rounded-lg border border-slate-300 bg-surface hover:bg-slate-50" aria-label="Next year"><ChevronRight className="size-4" /></Link>
                <LinkButton href={`/hr/leave/new?employee=${e.id}`}>Enter leave</LinkButton>
              </div>
            </div>
            <Card className="p-4">
              <BalanceTable balances={balances} />
              <AdjustLeave employeeId={e.id} fy={fy} balances={balances} />
            </Card>
            <div className="mt-4"><LeaveTable rows={leaveRows} mode="admin" empty="No leave this year." /></div>
          </section>
        </div>

        {payroll && (
          <div className="space-y-6">
            <SalaryPanel employeeId={e.id} salaries={(sal.data ?? []) as { id: string; effective_from: string; pay_type: string; amount: number; note: string | null }[]} joinMonth={e.join_date.slice(0, 7)} />
            <CommissionPanel employeeId={e.id} joinMonth={e.join_date.slice(0, 7)} figures={commFigures}
              rules={(comm.data ?? []) as { id: string; effective_from: string; rate_pct: number; max_days: number | null; exclude_retailers: string[]; note: string | null }[]}
              shops={(shops.data ?? []) as { id: string; shop_name: string }[]} />
            <Card className="p-5">
              <h2 className="mb-3 font-semibold">Payslips</h2>
              {(slips.data ?? []).length === 0 ? <p className="text-sm text-text-2">None yet.</p> : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {((slips.data ?? []) as { id: string; month: string; net_pay: number; paid_at: string | null; run_id: string }[]).map((s) => {
                    const st = s.paid_at ? RUN_STATUS.paid : RUN_STATUS[runStatus.get(s.run_id) ?? "draft"];
                    return (
                      <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                        <Link href={`/hr/payroll/${s.month.slice(0, 7)}/${e.id}`} className="font-medium hover:underline">{monthLabel(s.month)}</Link>
                        <span className="flex items-center gap-2"><span className="tabular">{inr(s.net_pay, { decimals: false })}</span><Badge tone={st.tone}>{st.label}</Badge></span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Advances</h2><Link href={`/hr/advances?employee=${e.id}`} className="text-sm text-accent-700 hover:underline">Give advance</Link></div>
              {(adv.data ?? []).length === 0 ? <p className="text-sm text-text-2">None.</p> : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {((adv.data ?? []) as { id: string; given_on: string; amount: number; outstanding: number }[]).map((a) => (
                    <li key={a.id} className="flex justify-between gap-2 py-2">
                      <span>{date(a.given_on)} · {inr(a.amount, { decimals: false })}</span>
                      <span className="tabular">{Number(a.outstanding) > 0 ? `${inr(a.outstanding, { decimals: false })} left` : <Badge tone="green">Recovered</Badge>}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
