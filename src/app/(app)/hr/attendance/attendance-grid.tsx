"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Card, cn } from "@/components/ui";
import { markDay } from "@/lib/hr-actions";
import { DAY_CELL, WEEKDAYS_SHORT, days as fmt, type DayKind, type DayRow } from "@/lib/hr";

type Row = { id: string; name: string; code: string; days: DayRow[] };
const NEXT: Partial<Record<DayKind, "present" | "absent" | "half_day">> = { work: "absent", absent: "half_day", half_day: "present" };
const AFTER: Record<string, DayKind> = { present: "work", absent: "absent", half_day: "half_day" };

// Tap a working day: Present → Absent → Half day → Present. Saved at once.
export function AttendanceGrid({ rows: initial, today, locked }: { rows: Row[]; today: string; locked: boolean }) {
  const router = useRouter();
  const [rows, setRows] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();
  const dates = rows[0]?.days.map((d) => d.day) ?? [];

  function tap(r: Row, d: DayRow) {
    const mark = NEXT[d.kind];
    if (!mark || locked || d.day > today) return;
    const key = r.id + d.day;
    setBusy(key); setError(null);
    start(async () => {
      const res = await markDay(r.id, d.day, mark);
      setBusy(null);
      if (!res.ok) return setError(res.error);
      setRows((all) => all.map((x) => x.id !== r.id ? x : { ...x, days: x.days.map((y) => y.day !== d.day ? y : { ...y, kind: AFTER[mark] }) }));
      router.refresh();
    });
  }

  const totals = (r: Row) => r.days.reduce((t, d) => ({ p: t.p + Number(d.worked), l: t.l + Number(d.paid_leave) + Number(d.unpaid_leave), a: t.a + Number(d.absent) }), { p: 0, l: 0, a: 0 });

  return (
    <>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <Card className="overflow-x-auto">
        <table className="text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
            <tr>
              <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2 text-left font-medium">Employee</th>
              {dates.map((d) => {
                const dt = new Date(d + "T00:00:00");
                return <th key={d} className={cn("w-8 px-0.5 py-1 text-center font-medium", d === today && "text-primary")}><span className="block">{dt.getDate()}</span><span className="block text-[10px] font-normal">{WEEKDAYS_SHORT[dt.getDay()].slice(0, 2)}</span></th>;
              })}
              <th className="px-2 py-2 text-right font-medium">Present</th><th className="px-2 py-2 text-right font-medium">Leave</th><th className="px-3 py-2 text-right font-medium">Absent</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const t = totals(r);
              return (
                <tr key={r.id}>
                  <td className="sticky left-0 z-10 bg-surface px-3 py-1.5 whitespace-nowrap"><span className="text-sm font-medium">{r.name}</span><span className="block text-[11px] text-slate-500">{r.code}</span></td>
                  {r.days.map((d) => {
                    const c = DAY_CELL[d.kind];
                    const can = !!NEXT[d.kind] && !locked && d.day <= today;
                    const label = `${r.name}, ${d.day}: ${d.holiday ?? (d.leave_code ? `${c.label} (${d.leave_code})` : c.label)}`;
                    return (
                      <td key={d.day} className="p-0.5 text-center">
                        {can ? (
                          <button type="button" onClick={() => tap(r, d)} aria-label={`${label}. Tap to change.`} title={label}
                            className={cn("grid h-8 w-8 place-items-center rounded-md transition-colors hover:ring-2 hover:ring-primary/40", d.day > today ? "text-slate-300" : c.cls, busy === r.id + d.day && "animate-pulse")}>
                            {d.day > today ? "" : c.short}
                          </button>
                        ) : (
                          <span title={label} className={cn("grid h-8 w-8 place-items-center rounded-md", d.day > today && d.kind === "work" ? "text-slate-300" : c.cls)}>
                            {d.day > today && d.kind === "work" ? "" : d.kind === "leave" || d.kind === "half_leave" ? (d.leave_code ?? c.short) : c.short}
                          </span>
                        )}
                      </td>
                    );
                  })}
                  <td className="tabular px-2 text-right text-sm">{fmt(t.p)}</td>
                  <td className="tabular px-2 text-right text-sm">{fmt(t.l)}</td>
                  <td className={cn("tabular px-3 text-right text-sm", t.a > 0 && "font-semibold text-red-700")}>{fmt(t.a)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-text-2">
        {(["work", "absent", "half_day", "leave", "holiday", "weekly_off"] as DayKind[]).map((k) => (
          <li key={k} className="flex items-center gap-1.5"><span className={cn("grid h-5 min-w-5 place-items-center rounded px-1 text-[10px]", DAY_CELL[k].cls)}>{k === "leave" ? "PL" : DAY_CELL[k].short}</span>{DAY_CELL[k].label}</li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-text-2">{locked ? "This month's payroll is approved; reopen it in Payroll to change attendance." : "Tap a working day to mark it absent, then half day, then present again. Leave is entered in Leave."}</p>
    </>
  );
}
