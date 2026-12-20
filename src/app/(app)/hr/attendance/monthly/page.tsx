import Link from "next/link";
import type { Metadata } from "next";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { monthLabel, monthParam, shiftMonth } from "@/lib/incentive";
import { Card } from "@/components/ui";
import { EmptyState } from "@/components/empty-state";
import { hoursText, officeMonth } from "@/lib/office-days";

export const metadata: Metadata = { title: "Monthly check-in sheet" };

// A month of office check-ins per person; salary is not changed by it (0073).
export default async function OfficeMonthPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  await requireRole("super_admin", "manager");
  const today = todayIST();
  const month = monthParam((await searchParams).month, today);
  const rows = await officeMonth(await createClient(), month, today);
  const thisMonth = today.slice(0, 8) + "01";
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={`/hr/attendance/monthly?month=${shiftMonth(month, -1).slice(0, 7)}`} className="grid size-9 place-items-center rounded-lg border border-slate-300 bg-surface hover:bg-slate-50" aria-label="Previous month"><ChevronLeft className="size-4" /></Link>
        <span className="min-w-40 text-center text-lg font-semibold">{monthLabel(month)}</span>
        {month < thisMonth ? <Link href={`/hr/attendance/monthly?month=${shiftMonth(month, 1).slice(0, 7)}`} className="grid size-9 place-items-center rounded-lg border border-slate-300 bg-surface hover:bg-slate-50" aria-label="Next month"><ChevronRight className="size-4" /></Link> : <span className="size-9" />}
        <span className="flex-1" />
        <Link href="/hr/attendance/days" className="text-sm font-medium text-primary hover:underline">Daily check-ins</Link>
        <a href={`/hr/attendance/monthly/export?month=${month.slice(0, 7)}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"><Download className="size-4" aria-hidden />Excel</a>
      </div>
      <Card>
        {rows.length === 0 ? (
          <EmptyState art="check" title="Nobody checks in yet">Salesmen and Managers show here once they check in at the office.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-text-2">
                <tr className="border-b border-slate-100">
                  {["Person", "Days present", "Late", "Hours", "Avg. check-in", "Not checked out", "Field starts", "Out outside office", "Shops", "Km"].map((h) => <th key={h} className="px-3 py-2.5 font-medium first:pl-4">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-medium">{r.name}<span className="block text-xs font-normal text-text-3">{r.role === "manager" ? "Manager" : "Salesman"}</span></td>
                    <td className="px-3 py-2.5">{r.present}</td>
                    <td className="px-3 py-2.5">{r.late || "—"}</td>
                    <td className="px-3 py-2.5">{hoursText(r.minutes)}</td>
                    <td className="px-3 py-2.5">{r.avgIn}</td>
                    <td className="px-3 py-2.5">{r.notOut || "—"}</td>
                    <td className="px-3 py-2.5">{r.fieldStarts || "—"}</td>
                    <td className="px-3 py-2.5">{r.outside || "—"}</td>
                    <td className="px-3 py-2.5">{r.shops || "—"}</td>
                    <td className="px-3 py-2.5">{r.km || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="mt-3 text-xs text-text-3">Hours count only days with both a check-in and a check-out. This sheet never changes salaries: absences and half days are still marked in Attendance.</p>
    </>
  );
}
