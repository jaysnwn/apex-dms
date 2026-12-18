import "server-only";

import { createClient } from "@/lib/supabase/server";

// The cost of one finished product, step by step (INR per unit, without GST):
// goods (China unit price) → shipping, duty & clearing → packaging → packing
// labour → freight to the selling warehouse = cost; + margin = sale price (what the customer is billed).
// Planned from the planning sheet and the packaging pieces' chosen quotes;
// actual from the newest packed or transferred batch.
export type CostParts = { goods: number; import: number; packaging: number; labour: number; freight: number };
export const PART_LABELS: [keyof CostParts, string][] = [
  ["goods", "Product (factory price)"],
  ["import", "Shipping, duty & clearing"],
  ["packaging", "Packaging"],
  ["labour", "Packing labour"],
  ["freight", "Freight to selling warehouse"],
];
export const total = (p: CostParts) => p.goods + p.import + p.packaging + p.labour + p.freight;

export type Plan = {
  currency: string; unitPrice: number | null; rate: number | null; importPerUnit: number | null;
  labourPerUnit: number | null; freightPerUnit: number | null; marginPct: number | null; notes: string | null;
} | null;
export type PackagingCost = { itemId: string; name: string; perProduct: number; unitInr: number | null; source: "quote" | "cost" | null };
export type Actual = { batchId: string; batchNo: string; receivedOn: string | null; source: string; parts: CostParts; unitCost: number } | null;
export type ProductCost = { plan: Plan; planned: CostParts | null; packaging: PackagingCost[]; actual: Actual };

const n = (v: unknown) => (v == null || v === "" ? 0 : Number(v));

export async function loadProductCosts(productIds: string[]): Promise<Map<string, ProductCost>> {
  const out = new Map<string, ProductCost>();
  if (productIds.length === 0) return out;
  const supabase = await createClient();
  const [{ data: plans }, { data: projects }, { data: rates }, { data: batches }, { data: cancelledJobs }] = await Promise.all([
    supabase.from("product_costing").select("*").in("product_id", productIds),
    supabase.from("packaging_projects").select("id, product_id").in("product_id", productIds).neq("status", "cancelled"),
    supabase.from("exchange_rates").select("currency, rate, rate_date").order("rate_date", { ascending: false }).limit(20),
    supabase.from("stock_batches").select("id, batch_no, product_id, source_type, source_id, unit_cost, cost_parts, received_on, created_at")
      .in("product_id", productIds).in("source_type", ["work_order", "transfer"]).order("received_on", { ascending: false }).order("created_at", { ascending: false }).limit(500),
    supabase.from("packing_jobs").select("batch_id").eq("status", "cancelled").in("product_id", productIds),
  ]);
  const lastRate: Record<string, number> = { INR: 1 };
  for (const r of rates ?? []) if (!lastRate[r.currency]) lastRate[r.currency] = Number(r.rate);

  const projIds = (projects ?? []).map((p) => p.id);
  const projProduct = new Map((projects ?? []).map((p) => [p.id as string, p.product_id as string]));
  const { data: pieces } = projIds.length
    ? await supabase.from("packaging_items").select("id, project_id, name, qty_per_unit, product_id, products(purchase_cost, purchase_cost_mode, gst_rate)").in("project_id", projIds).eq("status", "active").order("sort_order")
    : { data: [] as never[] };
  const pieceIds = (pieces ?? []).map((p) => p.id);
  const { data: quotes } = pieceIds.length
    ? await supabase.from("packaging_quotes").select("item_id, currency, unit_price").in("item_id", pieceIds).eq("is_chosen", true)
    : { data: [] as never[] };
  const chosen = new Map((quotes ?? []).map((q) => [q.item_id as string, q]));

  const pkgBy = new Map<string, PackagingCost[]>();
  for (const it of pieces ?? []) {
    const productId = projProduct.get(it.project_id as string)!;
    const q = chosen.get(it.id);
    const prod = it.products as unknown as { purchase_cost: number; purchase_cost_mode: string; gst_rate: number } | null;
    let unitInr: number | null = null;
    let source: PackagingCost["source"] = null;
    if (q && lastRate[q.currency]) { unitInr = Number(q.unit_price) * lastRate[q.currency]; source = "quote"; }
    else if (prod && Number(prod.purchase_cost) > 0) {
      unitInr = prod.purchase_cost_mode === "inclusive" ? Number(prod.purchase_cost) / (1 + Number(prod.gst_rate) / 100) : Number(prod.purchase_cost);
      source = "cost";
    }
    pkgBy.set(productId, [...(pkgBy.get(productId) ?? []), { itemId: it.id, name: it.name, perProduct: Number(it.qty_per_unit), unitInr, source }]);
  }

  const cancelled = new Set((cancelledJobs ?? []).map((j) => j.batch_id as string));
  const actualBy = new Map<string, Actual>();
  for (const b of batches ?? []) {
    if (actualBy.has(b.product_id) || cancelled.has(b.id)) continue;
    const p = (b.cost_parts ?? {}) as Record<string, unknown>;
    actualBy.set(b.product_id, {
      batchId: b.id, batchNo: b.batch_no, receivedOn: b.received_on, source: b.source_type, unitCost: Number(b.unit_cost),
      parts: { goods: n(p.goods), import: n(p.import), packaging: n(p.packaging), labour: n(p.labour), freight: n(p.freight) },
    });
  }

  const planBy = new Map((plans ?? []).map((p) => [p.product_id as string, p]));
  for (const id of productIds) {
    const p = planBy.get(id);
    const pk = pkgBy.get(id) ?? [];
    const plan: Plan = p ? {
      currency: p.plan_currency, unitPrice: p.plan_unit_price != null ? Number(p.plan_unit_price) : null, rate: p.plan_rate != null ? Number(p.plan_rate) : null,
      importPerUnit: p.plan_import_per_unit != null ? Number(p.plan_import_per_unit) : null, labourPerUnit: p.labour_per_unit != null ? Number(p.labour_per_unit) : null,
      freightPerUnit: p.plan_freight_per_unit != null ? Number(p.plan_freight_per_unit) : null, marginPct: p.margin_pct != null ? Number(p.margin_pct) : null, notes: p.notes,
    } : null;
    const packaging = pk.reduce((t, x) => t + (x.unitInr ?? 0) * x.perProduct, 0);
    const planned: CostParts | null = plan || pk.length ? {
      goods: plan?.unitPrice != null ? plan.unitPrice * (plan.currency === "INR" ? 1 : plan.rate ?? 0) : 0,
      import: plan?.importPerUnit ?? 0,
      packaging,
      labour: plan?.labourPerUnit ?? 0,
      freight: plan?.freightPerUnit ?? 0,
    } : null;
    out.set(id, { plan, planned, packaging: pk, actual: actualBy.get(id) ?? null });
  }
  return out;
}
