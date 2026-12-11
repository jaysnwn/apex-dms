import "server-only";
import { createClient } from "@/lib/supabase/server";
import { inr } from "@/lib/format";

// What command_center() (migration 0051) returns.
export type Point = { d: string; s: number; n: number; c: number; p: number };
export type SalesmanRow = {
  id: string | null; name: string; active: boolean;
  sales: number; invoices: number; customers: number; sale_days: number;
  gst: number; nongst: number; b2b: number;
  collections: number; payments: number; coll_gst: number; coll_nongst: number;
  visits: number | null; shops_visited: number | null;
};
export type Txn =
  | { kind: "invoice"; id: string; date: string; no: string; shop: string; amount: number; tax: number; gst: boolean; open: number }
  | { kind: "payment"; id: string; date: string; no: string; shop: string; amount: number; method: string; verified: boolean };
export type CommandData = {
  from: string; to: string; days: number; days_so_far: number; prev_from: string; prev_to: string; generated_at: string;
  sales: {
    total: number; invoices: number; customers: number; tax: number; returns: number; returns_count: number;
    gst: { total: number; invoices: number; tax: number };
    nongst: { total: number; invoices: number };
    b2b: { total: number; invoices: number; shops: number; tax: number };
    prev: { total: number; invoices: number };
  };
  collections: {
    total: number; payments: number; shops: number; cash: number; upi: number; other: number; unverified: number;
    gst: number; nongst: number; b2b: number; not_applied: number;
    prev: { total: number; payments: number };
  };
  series: Point[];
  salesmen: SalesmanRow[];
  transactions: Txn[] | null;
};

// What salesman_progress() returns (migration 0049): his targets as of a day.
export type Figures = { sales_target: number; sales: number; collection_target: number; collection: number };
export type Progress = {
  day: string; has_target: boolean; period_start: string; period_end: string; working_days_left: number;
  daily: Figures; weekly: Figures; monthly: Figures;
};

const num = (v: unknown) => Number(v ?? 0);

export async function loadCommand(from: string, to: string, salesmanId?: string): Promise<{ data?: CommandData; error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("command_center", { p_from: from, p_to: to, ...(salesmanId ? { p_salesman: salesmanId } : {}) });
  if (error) return { error: error.message };
  const d = data as unknown as CommandData;
  // numbers come back as JSON numbers already; make sure of it for the maths
  d.series = (d.series ?? []).map((p) => ({ d: p.d, s: num(p.s), n: num(p.n), c: num(p.c), p: num(p.p) }));
  d.salesmen = (d.salesmen ?? []).map((r) => ({ ...r, sales: num(r.sales), collections: num(r.collections), gst: num(r.gst), nongst: num(r.nongst), b2b: num(r.b2b), coll_gst: num(r.coll_gst), coll_nongst: num(r.coll_nongst) }));
  return { data: d };
}

export async function loadProgress(ids: string[], day: string): Promise<Map<string, Progress>> {
  const supabase = await createClient();
  const out = new Map<string, Progress>();
  await Promise.all(ids.map(async (id) => {
    const { data } = await supabase.rpc("salesman_progress", { p_salesman: id, p_day: day });
    if (data) out.set(id, data as unknown as Progress);
  }));
  return out;
}

export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);
export const change = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);

// One line per salesman, from his real figures: what he is closest to, or what he has done.
// Returns null when there is nothing worth saying (no target and no sales).
export function motivation(name: string, p: Progress | undefined, rank: number | null, isToday: boolean): { text: string; tone: "green" | "blue" | "slate" } | null {
  const first = name.split(" ")[0];
  if (!p) return null;
  const m = p.monthly, d = p.daily;
  if (m.sales_target > 0 && m.sales >= m.sales_target) return { text: `Congratulations ${first}! Monthly sales target achieved.`, tone: "green" };
  if (m.collection_target > 0 && m.collection >= m.collection_target) return { text: `Congratulations ${first}! Monthly collection target achieved.`, tone: "green" };
  if (isToday && d.sales_target > 0 && d.sales >= d.sales_target) return { text: `${first} has hit today's sales target.`, tone: "green" };
  if (isToday && d.sales_target > 0 && d.sales > 0) {
    const gap = d.sales_target - d.sales;
    if (gap <= d.sales_target * 0.35) return { text: `${first} is just ${inr(gap, { decimals: false })} away from today's sales target.`, tone: "blue" };
  }
  if (rank === 1 && (m.sales > 0)) return { text: `${first} is leading the sales leaderboard.`, tone: "blue" };
  if (m.sales_target > 0 && m.sales > 0) {
    const left = m.sales_target - m.sales;
    const share = m.sales / m.sales_target;
    if (share >= 0.8) return { text: `One more push: ${first} needs ${inr(left, { decimals: false })} for the monthly sales target.`, tone: "blue" };
    if (isToday && d.sales > 0) return { text: `Great start, ${first}! Keep the momentum going.`, tone: "slate" };
  }
  return null;
}
