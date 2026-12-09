import "server-only";

import { createClient } from "@/lib/supabase/server";
import { addDays, todayIST } from "@/lib/gst";
import { signProductImages } from "@/lib/images";
import { toShops, toSummary, type IncentiveShop, type IncentiveSummary } from "@/lib/incentive";
import { allRows } from "@/lib/all-rows";

export type SupabaseServer = Awaited<ReturnType<typeof createClient>>;

// ---------------------------------------------------------------------------
// Home: day / week / month targets, today, recent orders
// ---------------------------------------------------------------------------
export type PeriodFigures = { sales_target: number; sales: number; collection_target: number; collection: number };
export type Progress = {
  day: string;
  has_target: boolean;
  period_start: string;
  period_end: string;
  working_days: number;
  working_days_left: number;
  week_start: string;
  week_end: string;
  daily: PeriodFigures & { visits_planned: number; visits_done: number; visits_missed: number };
  weekly: PeriodFigures;
  monthly: PeriodFigures;
};

export type HomeData = {
  today: string;
  progress: Progress | null;
  pendingQuotes: { count: number; value: number }; // quotations not invoiced yet
  today_: { quotes: number; quoteValue: number; routeNames: string[] };
  nextVisit: { retailer_id: string; shop_name: string; city: string | null } | null;
  recent: { id: string; order_no: string; status: string; grand_total: number; created_at: string; shop_name: string }[];
  expensesPending: number;
  incentive: IncentiveSummary | null;
  withMe: WithMe;
};

// Money the salesman has collected but the office has not verified yet.
export type WithMe = { total: number; count: number; byMethod: Record<string, number>; oldest: string | null; rejected: number };

const num = (v: unknown) => Number(v ?? 0) || 0;
export function toProgress(j: Record<string, unknown> | null | undefined): Progress | null {
  if (!j) return null;
  const fig = (x: unknown) => {
    const o = (x ?? {}) as Record<string, unknown>;
    return { sales_target: num(o.sales_target), sales: num(o.sales), collection_target: num(o.collection_target), collection: num(o.collection) };
  };
  const d = (j.daily ?? {}) as Record<string, unknown>;
  return {
    day: String(j.day), has_target: !!j.has_target,
    period_start: String(j.period_start), period_end: String(j.period_end),
    working_days: num(j.working_days), working_days_left: num(j.working_days_left),
    week_start: String(j.week_start), week_end: String(j.week_end),
    daily: { ...fig(d), visits_planned: num(d.visits_planned), visits_done: num(d.visits_done), visits_missed: num(d.visits_missed) },
    weekly: fig(j.weekly),
    monthly: fig(j.monthly),
  };
}

// One round of queries: the figures come from salesman_progress() in the database.
export async function getHome(supabase: SupabaseServer, userId: string): Promise<HomeData> {
  const today = todayIST();
  const monthStart = today.slice(0, 8) + "01";
  const todayStart = `${today}T00:00:00+05:30`;
  const [prog, quotes, visits, plans, recent, exp, inc, withMe, todayAllRes] = await Promise.all([
    supabase.rpc("salesman_progress", { p_salesman: userId }),
    supabase.from("orders").select("grand_total").eq("salesman_id", userId).eq("status", "quotation"),
    supabase.from("visits").select("retailer_id, status, retailers(shop_name, billing_city, route_sequence)").eq("salesman_id", userId).eq("planned_date", today).in("status", ["planned", "in_progress"]),
    supabase.from("route_plans").select("routes(name)").eq("salesman_id", userId).eq("plan_date", today),
    supabase.from("orders").select("id, order_no, status, grand_total, created_at, retailers(shop_name)").eq("salesman_id", userId).order("created_at", { ascending: false }).limit(5),
    supabase.from("expenses").select("id", { count: "exact", head: true }).eq("employee_id", userId).in("status", ["submitted", "returned"]),
    supabase.rpc("salesman_incentive", { p_salesman: userId, p_month: monthStart }),
    getWithMe(supabase, userId, today),
    // every order taken today, invoiced or not
    supabase.from("orders").select("grand_total").eq("salesman_id", userId).neq("status", "cancelled").gte("created_at", todayStart),
  ]);

  type V = { retailer_id: string; retailers: { shop_name: string; billing_city: string | null; route_sequence: number | null } | null };
  const pending = ((visits.data ?? []) as unknown as V[]).filter((v) => v.retailers)
    .sort((a, b) => (a.retailers!.route_sequence ?? 999) - (b.retailers!.route_sequence ?? 999));
  const first = pending[0];
  const sum = (rows: { grand_total?: number }[] | null) => (rows ?? []).reduce((s, r) => s + Number(r.grand_total ?? 0), 0);

  return {
    today,
    progress: prog.error ? null : toProgress(prog.data as Record<string, unknown> | null),
    pendingQuotes: { count: (quotes.data ?? []).length, value: sum(quotes.data as { grand_total: number }[] | null) },
    today_: {
      quotes: (todayAllRes.data ?? []).length,
      quoteValue: sum(todayAllRes.data as { grand_total: number }[] | null),
      routeNames: (plans.data ?? []).map((p) => (p.routes as unknown as { name: string } | null)?.name ?? "Route"),
    },
    nextVisit: first ? { retailer_id: first.retailer_id, shop_name: first.retailers!.shop_name, city: first.retailers!.billing_city } : null,
    recent: (recent.data ?? []).map((o) => ({
      id: o.id, order_no: o.order_no, status: o.status, grand_total: Number(o.grand_total), created_at: o.created_at,
      shop_name: (o.retailers as unknown as { shop_name: string } | null)?.shop_name ?? "",
    })),
    expensesPending: exp.count ?? 0,
    incentive: inc.error ? null : toSummary(inc.data as Record<string, unknown> | null),
    withMe,
  };
}

export async function getWithMe(supabase: SupabaseServer, userId: string, today = todayIST()): Promise<WithMe> {
  const [{ data: open }, { count: rejected }] = await Promise.all([
    supabase.from("payments").select("amount, method, payment_date").eq("collected_by", userId).is("verified_at", null).in("status", ["received", "cheque_pending"]).order("payment_date"),
    supabase.from("payments").select("id", { count: "exact", head: true }).eq("collected_by", userId).eq("status", "cancelled").ilike("notes", "%Rejected at verification%").gte("payment_date", addDays(today, -14)),
  ]);
  const byMethod: Record<string, number> = {};
  for (const p of open ?? []) byMethod[p.method as string] = (byMethod[p.method as string] ?? 0) + Number(p.amount);
  return {
    total: (open ?? []).reduce((t, p) => t + Number(p.amount), 0),
    count: (open ?? []).length,
    byMethod,
    oldest: (open ?? [])[0]?.payment_date ?? null,
    rejected: rejected ?? 0,
  };
}

// The salesman's own collections with their verification state.
export type MyCollection = {
  id: string; receipt_no: string; payment_date: string; amount: number; method: string; reference_no: string | null;
  status: string; verified_at: string | null; notes: string | null; shop_name: string; retailer_id: string;
};
export async function getMyCollections(supabase: SupabaseServer, userId: string, since: string): Promise<MyCollection[]> {
  const { data } = await supabase
    .from("payments")
    .select("id, receipt_no, payment_date, amount, method, reference_no, status, verified_at, notes, retailer_id, retailers(shop_name)")
    .eq("collected_by", userId)
    .or(`payment_date.gte.${since},verified_at.is.null`)
    .order("payment_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(300);
  return (data ?? []).map((r) => ({
    id: r.id, receipt_no: r.receipt_no, payment_date: r.payment_date, amount: Number(r.amount), method: r.method,
    reference_no: r.reference_no, status: r.status, verified_at: r.verified_at, notes: r.notes, retailer_id: r.retailer_id,
    shop_name: (r.retailers as unknown as { shop_name: string } | null)?.shop_name ?? "",
  }));
}

// Incentive for one salesman and month, with the per-shop list.
export async function getIncentive(supabase: SupabaseServer, userId: string, month: string): Promise<{ summary: IncentiveSummary | null; shops: IncentiveShop[] }> {
  const [{ data: j }, { data: rows }] = await Promise.all([
    supabase.rpc("salesman_incentive", { p_salesman: userId, p_month: month }),
    supabase.rpc("incentive_shops", { p_salesman: userId, p_month: month }),
  ]);
  return { summary: toSummary(j as Record<string, unknown> | null), shops: toShops(rows as Record<string, unknown>[] | null) };
}

// ---------------------------------------------------------------------------
// Every outlet of the business (0049: the route is a reminder, not a limit).
// "mine" = assigned to him or on a route he covers.
// ---------------------------------------------------------------------------
export type Outlet = {
  id: string; code: string; shop_name: string; owner_name: string | null; mobile: string | null; city: string | null; address: string | null;
  route_id: string | null; route_name: string | null; credit_days: number; credit_limit: number; status: string; classification: string | null;
  latitude: number | null; longitude: number | null; outstanding: number; overdue: number; onRouteToday: boolean; mine: boolean;
};

export async function getOutlets(supabase: SupabaseServer, userId: string): Promise<Outlet[]> {
  const today = todayIST();
  const [{ data: rs }, { data: bal }, { data: visits }] = await Promise.all([
    supabase.from("retailers")
      .select("id, code, shop_name, owner_name, mobile, billing_city, billing_address, route_id, route_sequence, credit_days, credit_limit, status, classification, latitude, longitude, salesman_id, routes(name, default_salesman_id)")
      .neq("status", "inactive")
      .eq("is_personal", false) // personal customers are not on routes (0048)
      .order("shop_name")
      .limit(2000),
    allRows(() => supabase.from("retailer_balances").select("retailer_id, outstanding, overdue").order("retailer_id")),
    supabase.from("visits").select("retailer_id").eq("salesman_id", userId).eq("planned_date", today),
  ]);
  const bMap = new Map((bal ?? []).map((b) => [b.retailer_id as string, b]));
  const onRoute = new Set((visits ?? []).map((v) => v.retailer_id as string));
  return (rs ?? []).map((r) => ({
    id: r.id, code: r.code, shop_name: r.shop_name, owner_name: r.owner_name, mobile: r.mobile, city: r.billing_city, address: r.billing_address,
    route_id: r.route_id, route_name: (r.routes as unknown as { name: string } | null)?.name ?? null,
    mine: r.salesman_id === userId || (r.routes as unknown as { default_salesman_id: string | null } | null)?.default_salesman_id === userId,
    credit_days: Number(r.credit_days), credit_limit: Number(r.credit_limit), status: r.status, classification: r.classification,
    latitude: r.latitude == null ? null : Number(r.latitude), longitude: r.longitude == null ? null : Number(r.longitude),
    outstanding: Number(bMap.get(r.id)?.outstanding ?? 0), overdue: Number(bMap.get(r.id)?.overdue ?? 0),
    onRouteToday: onRoute.has(r.id),
  }));
}

// ---------------------------------------------------------------------------
// Catalogue with live stock (available = on hand − reserved for invoices)
// ---------------------------------------------------------------------------
export type CatalogueItem = {
  id: string; name: string; sku: string; brand_id: string; brand_name: string; category: string | null; unit_code: string;
  price: number; price_mode: "inclusive" | "exclusive"; mrp: number; gst_rate: number; available: number; image_url: string | null;
};

export async function getCatalogue(supabase: SupabaseServer): Promise<{ items: CatalogueItem[]; maxDiscount: number; loadedAt: string }> {
  const [{ data: rows }, { data: stock }, { data: co }] = await Promise.all([
    supabase.from("catalog")
      .select("id, name, sku, brand_id, brand_name, category_name, unit_code, retailer_price, retailer_price_mode, mrp, gst_rate, image_path")
      .eq("is_active", true)
      .order("brand_name").order("name")
      .limit(3000),
    supabase.from("product_stock").select("product_id, available"),
    supabase.from("company_settings").select("salesman_max_discount").maybeSingle(),
  ]);
  const sMap = new Map((stock ?? []).map((s) => [s.product_id as string, Number(s.available)]));
  const urls = await signProductImages(supabase, (rows ?? []).map((r) => r.image_path));
  return {
    items: (rows ?? []).map((r) => ({
      id: r.id, name: r.name, sku: r.sku, brand_id: r.brand_id, brand_name: r.brand_name, category: r.category_name, unit_code: r.unit_code,
      price: Number(r.retailer_price), price_mode: r.retailer_price_mode, mrp: Number(r.mrp), gst_rate: Number(r.gst_rate),
      available: Math.max(0, sMap.get(r.id) ?? 0), image_url: r.image_path ? urls.get(r.image_path) ?? null : null,
    })),
    maxDiscount: Number(co?.salesman_max_discount ?? 5),
    loadedAt: new Date().toISOString(),
  };
}
