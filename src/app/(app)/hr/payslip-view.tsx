import { Badge, Card, cn } from "@/components/ui";
import { date, inr } from "@/lib/format";
import { monthLabel } from "@/lib/incentive";
import { PAY_METHOD_LABEL, PAY_TYPE_LABEL, days } from "@/lib/hr";
import { slabThreshold, toSummary } from "@/lib/incentive";
import { CommissionWorkingView, asCommission } from "./commission-working";

export type PayslipData = {
  id: string; month: string; pay_type: string; rate: number; days_in_month: number; weekly_off_days: number; holiday_days: number; worked_days: number;
  paid_leave_days: number; unpaid_leave_days: number; absent_days: number; not_employed_days: number; payable_days: number;
  base_pay: number; earnings: number; deductions: number; net_pay: number; paid_at: string | null; paid_on: string | null; paid_method: string | null; paid_reference: string | null;
};
export type PayslipLine = {
  id: string; kind: string; label: string; amount: number; source: string; edited: boolean;
  incentive_month?: string | null; incentive_payout_id?: string | null; commission_month?: string | null; detail?: Record<string, unknown> | null;
};
export const PAYSLIP_LINE_COLS = "id, kind, label, amount, source, edited, incentive_month, incentive_payout_id, commission_month, detail";

// How a salesman's incentive on the payslip was reached: each target, what he
// did, what it pays. "Estimate" until the payroll is approved.
function IncentiveWorking({ line }: { line: PayslipLine }) {
  const s = toSummary(line.detail ?? null);
  if (!s) return null;
  const sc = s.scheme;
  const byAmount = sc.collection_basis === "collected";
  const rows: [string, string, number][] = [
    ["Sales", `${inr(s.net_sales, { decimals: false })} of ${inr(sc.sales_target, { decimals: false })}`, s.sales_earned],
    ["Shops billed", `${s.billed_shops} of ${sc.billed_target}`, s.billed_earned],
    ["Smart shops", `${s.smart_shops} of ${sc.smart_target}`, s.smart_earned],
    ["Collection", byAmount
      ? `${inr(s.collected, { decimals: false })} collected${s.next_slab ? ` · ${inr(s.next_slab_gap, { decimals: false })} short of ${slabThreshold(s.next_slab, "collected")}` : ""}`
      : `${s.collection_pct.toFixed(1)}% of dues`, s.collection_earned],
  ];
  return (
    <div className="mb-1.5 ml-3 border-l-2 border-slate-200 pl-3 text-xs text-text-2">
      {!line.incentive_payout_id && <p className="mb-0.5 font-medium text-amber-700">Estimate as on the last calculation; fixed when the payroll is approved.</p>}
      {rows.map(([k, v, e]) => (
        <div key={k} className="flex justify-between gap-3 py-0.5"><span>{k}: {v}</span><span className="tabular">{e > 0 ? inr(e, { decimals: false }) : "—"}</span></div>
      ))}
    </div>
  );
}

// The payslip itself: what the employee sees, prints and what the office pays.
export function PayslipView({ slip, lines, employee, company, editor, draft = false }: {
  slip: PayslipData; lines: PayslipLine[]; company: string; draft?: boolean;
  employee: { full_name: string; emp_code: string; designation: string | null; join_date: string };
  editor?: React.ReactNode;
}) {
  const earn = lines.filter((l) => l.kind === "earning");
  const ded = lines.filter((l) => l.kind === "deduction");
  const row = (label: string, value: string, strong = false) => (
    <div className={cn("flex justify-between gap-3 py-1.5", strong && "font-semibold")}><span>{label}</span><span className="tabular">{value}</span></div>
  );
  return (
    <Card className="print-alone max-w-3xl p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <p className="text-xs font-medium tracking-wide text-text-2 uppercase">{company}</p>
          <h2 className="text-xl font-semibold">Payslip · {monthLabel(slip.month)}</h2>
        </div>
        {slip.paid_at ? <Badge tone="green">Paid {date(slip.paid_on)}</Badge> : <Badge tone="amber">Not paid yet</Badge>}
      </div>
      <dl className="grid gap-x-6 gap-y-2 border-b border-slate-200 py-4 text-sm sm:grid-cols-4">
        <div><dt className="text-xs text-text-2">Name</dt><dd className="font-medium">{employee.full_name}</dd></div>
        <div><dt className="text-xs text-text-2">Code</dt><dd className="font-medium">{employee.emp_code}</dd></div>
        <div><dt className="text-xs text-text-2">Designation</dt><dd className="font-medium">{employee.designation ?? "—"}</dd></div>
        <div><dt className="text-xs text-text-2">{PAY_TYPE_LABEL[slip.pay_type]}</dt><dd className="tabular font-medium">{inr(slip.rate, { decimals: false })}{slip.pay_type === "daily" ? " a day" : ""}</dd></div>
      </dl>

      <div className="grid gap-x-8 border-b border-slate-200 py-4 text-sm sm:grid-cols-2">
        <div>
          <h3 className="mb-1 text-xs font-medium text-text-2 uppercase">Days</h3>
          {slip.pay_type === "monthly" && row("Days in the month", String(slip.days_in_month))}
          {row("Days worked", days(slip.worked_days))}
          {row("Weekly offs", days(slip.weekly_off_days))}
          {row("Holidays", days(slip.holiday_days))}
          {Number(slip.paid_leave_days) > 0 && row("Paid leave", days(slip.paid_leave_days))}
          {Number(slip.unpaid_leave_days) > 0 && row("Unpaid leave", days(slip.unpaid_leave_days))}
          {Number(slip.absent_days) > 0 && row("Absent", days(slip.absent_days))}
          {Number(slip.not_employed_days) > 0 && row("Before joining / after leaving", days(slip.not_employed_days))}
          {row("Paid days", days(slip.payable_days), true)}
        </div>
        <div>
          <h3 className="mb-1 text-xs font-medium text-text-2 uppercase">Earnings</h3>
          {row(slip.pay_type === "daily" ? `Wages (${days(slip.payable_days)} × ${inr(slip.rate, { decimals: false })})` : "Salary", inr(slip.base_pay))}
          {earn.map((l) => <div key={l.id}>{row(l.label, inr(l.amount))}{l.source === "incentive" && l.detail ? <IncentiveWorking line={l} /> : null}{l.source === "commission" && asCommission(l.detail) ? <CommissionWorkingView w={asCommission(l.detail)!} estimate={slip.paid_at ? null : draft ? "Worked out from the money collected so far; fixed when the payroll is approved." : null} /> : null}</div>)}
          {row("Total earnings", inr(slip.earnings), true)}
          {ded.length > 0 && (
            <>
              <h3 className="mt-3 mb-1 text-xs font-medium text-text-2 uppercase">Deductions</h3>
              {ded.map((l) => <div key={l.id}>{row(l.label, inr(l.amount))}</div>)}
              {row("Total deductions", inr(slip.deductions), true)}
            </>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3 pt-4">
        <div className="text-sm text-text-2">
          {slip.paid_at ? <>Paid by {PAY_METHOD_LABEL[slip.paid_method ?? ""] ?? slip.paid_method}{slip.paid_reference ? ` · ${slip.paid_reference}` : ""} on {date(slip.paid_on)}</> : null}
        </div>
        <div className="text-right"><p className="text-xs text-text-2">Net pay</p><p className="tabular text-3xl font-bold">{inr(slip.net_pay)}</p></div>
      </div>
      {editor && <div className="print-hide mt-6 border-t border-slate-200 pt-4">{editor}</div>}
    </Card>
  );
}
