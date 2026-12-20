import Link from "next/link";
import type { Metadata } from "next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { Badge, Card } from "@/components/ui";
import { EmptyState } from "@/components/empty-state";
import { OFFICE_DAY_COLUMNS, hoursText, istTime, minutesBetween, nextDay, officePeople, shopTime, type OfficeDayRow } from "@/lib/office-days";
import { DayActions } from "./day-actions";

export const metadata: Metadata = { title: "Office check-ins" };

const shift = (d: string, n: number) => new Date(new Date(d + "T00:00:00Z").getTime() + n * 86400000).toISOString().slice(0, 10);
const dayLabel = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

// One day: every Salesman and Manager — office in and out, hours, shops, km, flags (0073).
export default async function OfficeDaysPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager");
  const today = todayIST();
  const q = (await searchParams).day;
  const day = q && /^\d{4}-\d{2}-\d{2}$/.test(q) && q <= today ? q : today;
  const sb = await createClient();
  const [people, { data: rows }, shops, { count: places }, { data: viewOnly }] = await Promise.all([
    officePeople(sb),
    sb.from("office_days").select(OFFICE_DAY_COLUMNS).eq("day", day),
    shopTime(sb, day, day),
    sb.from("attendance_places").select("id", { count: "exact", head: true }).eq("is_active", true),
    sb.rpc("is_view_only"),
  ]);
  const byUser = new Map(((rows ?? []) as OfficeDayRow[]).map((r) => [r.user_id, r]));
  const canAct = viewOnly !== true;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={`/hr/attendance/days?day=${shift(day, -1)}`} className="grid size-9 place-items-center rounded-lg border border-slate-300 bg-surface hover:bg-slate-50" aria-label="Previous day"><ChevronLeft className="size-4" /></Link>
        <span className="min-w-40 text-center text-lg font-semibold">{day === today ? "Today" : dayLabel(day)}</span>
        {day < today ? <Link href={`/hr/attendance/days?day=${nextDay(day)}`} className="grid size-9 place-items-center rounded-lg border border-slate-300 bg-surface hover:bg-slate-50" aria-label="Next day"><ChevronRight className="size-4" /></Link> : <span className="size-9" />}
        <span className="flex-1" />
        <Link href={`/hr/attendance/monthly?month=${day.slice(0, 7)}`} className="text-sm font-medium text-primary hover:underline">Monthly sheet</Link>
        {profile.role === "super_admin" && <Link href="/hr/attendance/places" className="text-sm font-medium text-primary hover:underline">Office places{places ? "" : " (not set)"}</Link>}
      </div>
      {!places && (
        <div className="mb-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
          No office place yet, so nobody is asked to check in. {profile.role === "super_admin" ? <Link href="/hr/attendance/places" className="font-medium underline">Add the office</Link> : "The Super Administrator adds it."}
        </div>
      )}
      <Card>
        {people.length === 0 ? (
          <EmptyState art="check" title="No Salesmen or Managers">They check in here once they have a login.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-text-2">
                <tr className="border-b border-slate-100">
                  <th className="px-4 py-2.5 font-medium">Person</th><th className="px-3 py-2.5 font-medium">In</th><th className="px-3 py-2.5 font-medium">Out</th>
                  <th className="px-3 py-2.5 font-medium">Hours</th><th className="px-3 py-2.5 font-medium">In shops</th><th className="px-3 py-2.5 font-medium">Km</th>
                  <th className="px-3 py-2.5 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {people.map((p) => {
                  const r = byUser.get(p.id);
                  const st = shops.get(`${p.id}:${day}`);
                  return (
                    <tr key={p.id} className="align-top">
                      <td className="px-4 py-2.5">
                        {r ? <Link href={`/hr/attendance/days/${r.id}`} className="font-medium text-primary hover:underline">{p.name}</Link> : <span className="font-medium">{p.name}</span>}
                        <span className="block text-xs text-text-3">{p.role === "manager" ? "Manager" : "Salesman"}</span>
                        <span className="mt-1 flex flex-wrap gap-1">
                          {!r && <Badge tone="slate">Not checked in</Badge>}
                          {r?.status === "pending" && <Badge tone="amber">Start from field: waiting</Badge>}
                          {r?.status === "refused" && <Badge tone="red">Field start refused</Badge>}
                          {r?.late && <Badge tone="amber">Late</Badge>}
                          {r && r.start_mode !== "office" && r.status !== "pending" && <Badge tone="blue">{r.start_mode === "admin" ? "Started by office" : "From field"}</Badge>}
                          {r?.checkout_outside && <Badge tone="amber">Out outside office</Badge>}
                          {r?.status === "in" && day < today && <Badge tone="red">Not checked out</Badge>}
                          {r?.status === "out" && r.checkout_by && r.checkout_by !== r.user_id && <Badge tone="slate">Out by office</Badge>}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 tabular-nums">{istTime(r?.checkin_at ?? null)}</td>
                      <td className="px-3 py-2.5 tabular-nums">{r?.status === "out" ? istTime(r.checkout_at) : "—"}</td>
                      <td className="px-3 py-2.5 tabular-nums">{r?.status === "out" ? hoursText(minutesBetween(r.checkin_at, r.checkout_at)) : r?.status === "in" ? `${hoursText(minutesBetween(r.checkin_at, new Date().toISOString()))} so far` : "—"}</td>
                      <td className="px-3 py-2.5 tabular-nums">{st ? `${st.shops} · ${hoursText(st.minutes)}` : "—"}</td>
                      <td className="px-3 py-2.5 tabular-nums">{r?.km != null ? r.km : "—"}</td>
                      <td className="px-3 py-2.5 text-right">
                        {canAct && <DayActions id={r?.id ?? null} userId={p.id} name={p.name} status={r?.status ?? "none"} isToday={day === today} checkinAt={r?.checkin_at ?? null} />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
