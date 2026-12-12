import { inr } from "@/lib/format";
import { bucketKey, bucketLabel, defaultGrain, weekLabel } from "@/lib/periods";

// What command_center() (migration 0052) returns.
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

// The period's days grouped for a chart: a point a day, a week or a month
// (by the period's length), only up to today.
export type Bar = { label: string; value: number; sub: string };
export function buckets(series: Point[], days: number, today: string, metric: "sales" | "collections"): Bar[] {
  const grain = defaultGrain(days);
  const map = new Map<string, { v: number; n: number; first: string; last: string }>();
  for (const p of series) {
    if (p.d > today) continue;
    const k = bucketKey(p.d, grain);
    const cur = map.get(k) ?? { v: 0, n: 0, first: p.d, last: p.d };
    map.set(k, { v: cur.v + (metric === "sales" ? p.s : p.c), n: cur.n + (metric === "sales" ? p.n : p.p), first: cur.first, last: p.d });
  }
  const noun = metric === "sales" ? "invoice" : "payment";
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => ({
    label: grain === "week" ? weekLabel(x.first, x.last) : bucketLabel(k, grain), value: x.v, sub: `${x.n} ${noun}${x.n === 1 ? "" : "s"}`,
  }));
}

// An office entry (office_entries, migration 0051) and a payment still with a salesman.
export type OfficeEntry = {
  kind: "order" | "payment"; id: string; doc_no: string; doc_date: string; shop_name: string; city: string | null;
  amount: number; status: string; entered_by: string | null; suggested: string | null;
};
export type HeldPayment = { id: string; receipt_no: string; date: string; amount: number; method: string; shop: string; salesman: string };
