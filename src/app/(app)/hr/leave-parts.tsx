import { Badge, Card } from "@/components/ui";
import { date } from "@/lib/format";
import { LEAVE_STATUS, days, leaveDates, type LeaveBalance, type LeaveRow } from "@/lib/hr";
import { LeaveButtons } from "./leave-buttons";

// Leave balance for a year, one row per type.
export function BalanceTable({ balances }: { balances: LeaveBalance[] }) {
  if (!balances.length) return <p className="text-sm text-text-2">No leave types are set up yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
          <tr>
            <th className="px-3 py-2">Leave</th><th className="px-3 py-2 text-right">For the year</th><th className="px-3 py-2 text-right">Carried</th>
            <th className="px-3 py-2 text-right">Adjusted</th><th className="px-3 py-2 text-right">Taken</th><th className="px-3 py-2 text-right">Waiting</th><th className="px-3 py-2 text-right">Left</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {balances.map((b) => (
            <tr key={b.leave_type_id}>
              <td className="px-3 py-2 font-medium">{b.name} {!b.is_paid && <Badge tone="slate" icon={false}>unpaid</Badge>}</td>
              <td className="tabular px-3 py-2 text-right">{b.yearly_days === null ? "—" : days(b.entitled)}</td>
              <td className="tabular px-3 py-2 text-right">{b.yearly_days === null ? "—" : days(b.carried)}</td>
              <td className="tabular px-3 py-2 text-right">{b.yearly_days === null ? "—" : days(b.adjusted)}</td>
              <td className="tabular px-3 py-2 text-right">{days(b.taken)}</td>
              <td className="tabular px-3 py-2 text-right">{Number(b.pending) > 0 ? days(b.pending) : "—"}</td>
              <td className="tabular px-3 py-2 text-right text-base font-bold">{b.yearly_days === null ? <span className="text-xs font-normal text-text-2">No limit</span> : days(b.balance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export type LeaveListRow = LeaveRow & { employee_name?: string; employee_code?: string; type_name: string; type_paid: boolean };

// Leave requests. mode: "admin" approves / rejects / cancels, "self" withdraws his own waiting ones.
export function LeaveTable({ rows, mode, showEmployee, empty }: { rows: LeaveListRow[]; mode: "admin" | "self" | "view"; showEmployee?: boolean; empty: string }) {
  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
          <tr>
            {showEmployee && <th className="px-4 py-2.5">Employee</th>}
            <th className="px-3 py-2.5">Dates</th><th className="px-3 py-2.5">Leave</th><th className="px-3 py-2.5 text-right">Days</th>
            <th className="px-3 py-2.5">Reason</th><th className="px-3 py-2.5">Status</th>{mode !== "view" && <th className="px-4 py-2.5" />}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 && <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">{empty}</td></tr>}
          {rows.map((l) => {
            const st = LEAVE_STATUS[l.status] ?? LEAVE_STATUS.pending;
            return (
              <tr key={l.id} className="align-top hover:bg-slate-50">
                {showEmployee && <td className="px-4 py-2.5"><span className="font-semibold">{l.employee_name}</span><span className="block text-xs text-slate-500">{l.employee_code}</span></td>}
                <td className="tabular px-3 py-2.5 whitespace-nowrap">{leaveDates(l.from_date, l.to_date, l.half_day)}<span className="block text-xs text-slate-500">asked {date(l.applied_at)}</span></td>
                <td className="px-3 py-2.5">{l.type_name}{!l.type_paid && <span className="block text-xs text-slate-500">unpaid</span>}</td>
                <td className="tabular px-3 py-2.5 text-right font-semibold">{days(l.days)}</td>
                <td className="max-w-64 px-3 py-2.5 text-slate-600">{l.reason ?? "—"}</td>
                <td className="px-3 py-2.5"><Badge tone={st.tone}>{st.label}</Badge>{l.decision_note && <span className="mt-1 block max-w-48 text-xs text-slate-500">{l.decision_note}</span>}</td>
                {mode !== "view" && <td className="px-4 py-2.5 text-right"><LeaveButtons id={l.id} status={l.status} mode={mode} /></td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}
