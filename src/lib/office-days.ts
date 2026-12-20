// Office check-in data for HR (0073): a day's list and a month's sheet.
// Server only (uses the signed-in person's database client; the page checks the role).

import type { createClient } from "@/lib/supabase/server";
import { time } from "@/lib/format";

type Sb = Awaited<ReturnType<typeof createClient>>;

export type OfficeDayRow = {
  id: string; user_id: string; day: string; status: "pending" | "in" | "out" | "refused"; start_mode: string;
  checkin_at: string | null; checkout_at: string | null; late: boolean; checkout_outside: boolean; km: number | null;
  checkin_distance_m: number | null; field_reason: string | null; checkout_reason: string | null; checkout_by: string | null;
};

export const OFFICE_DAY_COLUMNS =
  "id, user_id, day, status, start_mode, checkin_at, checkout_at, late, checkout_outside, km, checkin_distance_m, field_reason, checkout_reason, checkout_by";

export function minutesBetween(a: string | null, b: string | null) {
  return a && b ? Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000)) : 0;
}
export function hoursText(min: number) {
  return min > 0 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} m` : "—";
}
export function istTime(iso: string | null) {
  return time(iso);
}

// Salesmen and Managers (the people who check in), with names.
export async function officePeople(sb: Sb) {
  const { data: members } = await sb.from("tenant_members").select("user_id, role").in("role", ["salesman", "manager"]).eq("is_active", true);
  const ids = (members ?? []).map((m) => m.user_id as string);
  const { data: profs } = ids.length ? await sb.from("profiles").select("id, full_name").in("id", ids) : { data: [] };
  const name = new Map((profs ?? []).map((p) => [p.id as string, (p.full_name as string) || "—"]));
  return (members ?? []).map((m) => ({ id: m.user_id as string, role: m.role as string, name: name.get(m.user_id as string) ?? "—" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Field time: minutes inside shops (check-in to check-out) and the number of shops, per person, for days.
export async function shopTime(sb: Sb, from: string, to: string) {
  const { data } = await sb.from("visits").select("salesman_id, checkin_at, checkout_at")
    .not("checkin_at", "is", null).gte("checkin_at", `${from}T00:00:00+05:30`).lt("checkin_at", `${nextDay(to)}T00:00:00+05:30`).limit(5000);
  const out = new Map<string, { shops: number; minutes: number }>();
  for (const v of data ?? []) {
    const day = new Date(new Date(v.checkin_at as string).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
    const k = `${v.salesman_id}:${day}`;
    const cur = out.get(k) ?? { shops: 0, minutes: 0 };
    cur.shops += 1;
    cur.minutes += minutesBetween(v.checkin_at as string, (v.checkout_at as string) ?? null);
    out.set(k, cur);
  }
  return out;
}

export function nextDay(d: string) {
  return new Date(new Date(d + "T00:00:00Z").getTime() + 86400000).toISOString().slice(0, 10);
}

export type MonthRow = {
  id: string; name: string; role: string; present: number; late: number; minutes: number; avgIn: string;
  notOut: number; fieldStarts: number; outside: number; km: number; shops: number;
};

export async function officeMonth(sb: Sb, month: string, today: string): Promise<MonthRow[]> {
  const from = month.slice(0, 8) + "01";
  const last = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const [people, { data: days }, shops] = await Promise.all([
    officePeople(sb),
    sb.from("office_days").select(OFFICE_DAY_COLUMNS).gte("day", from).lte("day", last).limit(5000),
    shopTime(sb, from, last),
  ]);
  return people.map((p) => {
    const mine = ((days ?? []) as OfficeDayRow[]).filter((d) => d.user_id === p.id && (d.status === "in" || d.status === "out"));
    const ins = mine.filter((d) => d.checkin_at).map((d) => {
      const t = new Date(new Date(d.checkin_at!).getTime() + 5.5 * 3600e3);
      return t.getUTCHours() * 60 + t.getUTCMinutes();
    });
    const avg = ins.length ? Math.round(ins.reduce((a, b) => a + b, 0) / ins.length) : null;
    let shopCount = 0;
    for (const d of mine) shopCount += shops.get(`${p.id}:${d.day}`)?.shops ?? 0;
    return {
      id: p.id, name: p.name, role: p.role,
      present: mine.length,
      late: mine.filter((d) => d.late).length,
      minutes: mine.reduce((t, d) => t + minutesBetween(d.checkin_at, d.checkout_at), 0),
      avgIn: avg === null ? "—" : `${((Math.floor(avg / 60) + 11) % 12) + 1}:${String(avg % 60).padStart(2, "0")} ${avg >= 720 ? "pm" : "am"}`,
      notOut: mine.filter((d) => d.status === "in" && d.day < today).length,
      fieldStarts: mine.filter((d) => d.start_mode !== "office").length,
      outside: mine.filter((d) => d.checkout_outside).length,
      km: Math.round(mine.reduce((t, d) => t + Number(d.km ?? 0), 0) * 10) / 10,
      shops: shopCount,
    };
  });
}
