"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/actions";
import { searchSource, searchWords } from "@/lib/search-words";

const OFFICE = ["super_admin", "manager"] as const;
const FLOOR = ["super_admin", "manager", "warehouse"] as const;

export type Result = { ok?: boolean; error?: string; id?: string };

// ---------------------------------------------------------------------------
// Product search for purchase orders (every item type, including components)
// ---------------------------------------------------------------------------
export type SupplyProduct = {
  id: string;
  name: string;
  sku: string;
  unit_code: string;
  item_type: string | null;
  purchase_cost: number;
};

export async function searchSupplyProducts(q: string): Promise<SupplyProduct[]> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { data } = await searchSource(supabase, "products", "search_products", searchWords(q))
    .select("id, name, sku, unit_code, item_type, purchase_cost")
    .eq("is_active", true)
    .order("name")
    .limit(15);
  return (data ?? []).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    sku: r.sku as string,
    unit_code: r.unit_code as string,
    item_type: (r.item_type as string | null) ?? null,
    purchase_cost: Number(r.purchase_cost),
  }));
}

// ---------------------------------------------------------------------------
// Purchase orders
// ---------------------------------------------------------------------------
export type SupplyOrderInput = {
  orderId: string | null;
  supplierId: string;
  currency: "CNY" | "USD" | "INR";
  exchangeRate: number | null;
  rateDate: string | null;
  rateSource: string;
  warehouseId: string | null;
  orderDate: string;
  expectedReady: string | null;
  expectedDispatch: string | null;
  expectedArrival: string | null;
  paymentTerms: string;
  advancePct: number | null;
  notes: string;
  lines: { product_id: string; qty: number; unit_price: number; supplier_code?: string }[];
};

export async function saveSupplyOrder(o: SupplyOrderInput): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  if (o.currency !== "INR" && o.exchangeRate && o.rateDate) {
    // keep the rate in the history too (one per currency and day)
    await supabase.rpc("save_exchange_rate", { p_currency: o.currency, p_rate_date: o.rateDate, p_rate: o.exchangeRate, p_source: o.rateSource || null });
  }
  const { data, error } = await supabase.rpc("save_supply_order", {
    p_order_id: o.orderId as string,
    p_supplier_id: o.supplierId,
    p_currency: o.currency,
    p_exchange_rate: (o.currency === "INR" ? null : o.exchangeRate) as number,
    p_rate_date: (o.currency === "INR" ? null : o.rateDate) as string,
    p_rate_source: o.rateSource,
    p_warehouse_id: o.warehouseId as string,
    p_order_date: o.orderDate,
    p_expected_ready: o.expectedReady as string,
    p_expected_dispatch: o.expectedDispatch as string,
    p_expected_arrival: o.expectedArrival as string,
    p_payment_terms: o.paymentTerms,
    p_advance_pct: o.advancePct as number,
    p_notes: o.notes,
    p_lines: o.lines,
  });
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  return { ok: true, id: data as string };
}

export async function moveSupplyOrder(orderId: string, action: string, note?: string): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("move_supply_order", { p_order_id: orderId, p_action: action, p_note: note ?? null } as never);
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  return { ok: true };
}

export async function cancelSupplyOrder(orderId: string, reason: string): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_supply_order", { p_order_id: orderId, p_reason: reason });
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  return { ok: true };
}

export async function closeSupplyOrder(orderId: string, note: string): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("close_supply_order", { p_order_id: orderId, p_note: note });
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Goods receipt and QC
// ---------------------------------------------------------------------------
export type ReceiptInput = {
  orderId: string;
  warehouseId: string;
  receivedOn: string;
  vehicle: string;
  transporter: string;
  notes: string;
  lines: { order_line_id: string; received: number; damaged: number; short: number }[];
};

export async function receiveSupplyOrder(r: ReceiptInput): Promise<Result> {
  await requireRole(...FLOOR);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("receive_supply_order", {
    p_order_id: r.orderId,
    p_warehouse_id: r.warehouseId,
    p_received_on: r.receivedOn,
    p_vehicle: r.vehicle,
    p_transporter: r.transporter,
    p_notes: r.notes,
    p_lines: r.lines,
  });
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  return { ok: true, id: data as string };
}

export async function recordQc(lineId: string, accepted: number, rejected: number, targetWarehouseId: string | null, note: string): Promise<Result> {
  await requireRole(...FLOOR);
  const supabase = await createClient();
  const { error } = await supabase.rpc("qc_receipt_line", {
    p_line_id: lineId,
    p_accepted: accepted,
    p_rejected: rejected,
    p_target_warehouse_id: targetWarehouseId as string,
    p_note: note || null,
  } as never);
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  revalidatePath("/stock");
  return { ok: true };
}
