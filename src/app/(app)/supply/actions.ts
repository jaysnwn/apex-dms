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
  shipmentId?: string | null;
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
    ...(r.shipmentId ? { p_shipment_id: r.shipmentId } : {}),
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

// ---------------------------------------------------------------------------
// Shipments and landed cost (0057)
// ---------------------------------------------------------------------------
export type ShipmentInput = {
  shipmentId: string | null;
  mode: "sea" | "air" | "courier" | "road";
  forwarderId: string | null;
  blNo: string;
  containerNo: string;
  originPort: string;
  destinationPort: string;
  etd: string | null;
  eta: string | null;
  boeNo: string;
  boeDate: string | null;
  notes: string;
  lines: { order_line_id: string; qty: number; weight_kg: number | null; volume_cbm: number | null }[];
};

export async function saveShipment(s: ShipmentInput): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_shipment", {
    p_shipment_id: s.shipmentId as string,
    p_mode: s.mode,
    p_forwarder_id: s.forwarderId as string,
    p_bl_no: s.blNo,
    p_container_no: s.containerNo,
    p_origin_port: s.originPort,
    p_destination_port: s.destinationPort,
    p_etd: s.etd as string,
    p_eta: s.eta as string,
    p_boe_no: s.boeNo,
    p_boe_date: s.boeDate as string,
    p_notes: s.notes,
    p_lines: s.lines,
  });
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  return { ok: true, id: data as string };
}

export async function moveShipment(shipmentId: string, action: "in_transit" | "at_port" | "cleared", on: string, note?: string): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("move_shipment", { p_shipment_id: shipmentId, p_action: action, p_on: on, p_note: note ?? null } as never);
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  return { ok: true };
}

export async function cancelShipment(shipmentId: string, reason: string): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_shipment", { p_shipment_id: shipmentId, p_reason: reason });
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  return { ok: true };
}

export type ShipmentCostInput = {
  costId: string | null;
  shipmentId: string;
  costType: string;
  vendorId: string | null;
  billNo: string;
  billDate: string | null;
  currency: "INR" | "CNY" | "USD";
  amount: number;
  exchangeRate: number | null;
  basis: string | null;
  isEstimate: boolean;
  notes: string;
};

export async function saveShipmentCost(c: ShipmentCostInput): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  if (c.currency !== "INR" && c.exchangeRate && c.billDate) {
    await supabase.rpc("save_exchange_rate", { p_currency: c.currency, p_rate_date: c.billDate, p_rate: c.exchangeRate, p_source: "Shipment cost" });
  }
  const { data, error } = await supabase.rpc("save_shipment_cost", {
    p_cost_id: c.costId as string,
    p_shipment_id: c.shipmentId,
    p_cost_type: c.costType,
    p_vendor_id: c.vendorId as string,
    p_bill_no: c.billNo,
    p_bill_date: c.billDate as string,
    p_currency: c.currency,
    p_amount: c.amount,
    p_exchange_rate: (c.currency === "INR" ? null : c.exchangeRate) as number,
    p_basis: (c.costType === "import_igst" ? null : c.basis) as string,
    p_is_estimate: c.isEstimate,
    p_notes: c.notes,
  });
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  revalidatePath("/stock");
  return { ok: true, id: data as string };
}

export async function deleteShipmentCost(costId: string): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_shipment_cost", { p_cost_id: costId });
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  revalidatePath("/stock");
  return { ok: true };
}

export async function finalizeShipmentCosts(shipmentId: string, final: boolean, note: string): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("finalize_shipment_costs", { p_shipment_id: shipmentId, p_final: final, p_note: note || null } as never);
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  revalidatePath("/stock");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Supplier bills and payments (0058)
// ---------------------------------------------------------------------------
export type SupplyBillInput = {
  supplierId: string;
  kind: "goods" | "service" | "other";
  orderId: string | null;
  shipmentId: string | null;
  costIds: string[];
  supplierBillNo: string;
  billDate: string;
  dueDate: string | null;
  currency: "INR" | "CNY" | "USD";
  exchangeRate: number | null;
  amount: number;
  gstInr: number;
  notes: string;
};

export async function saveSupplyBill(b: SupplyBillInput): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  if (b.currency !== "INR" && b.exchangeRate) {
    await supabase.rpc("save_exchange_rate", { p_currency: b.currency, p_rate_date: b.billDate, p_rate: b.exchangeRate, p_source: "Supplier bill" });
  }
  const { data, error } = await supabase.rpc("save_supply_bill", {
    p_supplier_id: b.supplierId,
    p_kind: b.kind,
    p_order_id: b.orderId as string,
    p_shipment_id: b.shipmentId as string,
    p_cost_ids: (b.kind === "service" ? b.costIds : null) as string[],
    p_supplier_bill_no: b.supplierBillNo,
    p_bill_date: b.billDate,
    p_due_date: b.dueDate as string,
    p_currency: b.currency,
    p_exchange_rate: (b.currency === "INR" ? 1 : b.exchangeRate) as number,
    p_amount: b.amount,
    p_gst_inr: b.gstInr,
    p_notes: b.notes,
  });
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  return { ok: true, id: data as string };
}

export async function cancelSupplyBill(billId: string, reason: string): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_supply_bill", { p_bill_id: billId, p_reason: reason });
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  return { ok: true };
}

export type SupplyPaymentInput = {
  supplierId: string;
  paymentDate: string;
  currency: "INR" | "CNY" | "USD";
  amount: number;
  amountInr: number;
  method: string;
  reference: string;
  orderId: string | null;
  notes: string;
  allocations: { bill_id: string; amount: number }[];
};

export async function recordSupplyPayment(p: SupplyPaymentInput): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_supply_payment", {
    p_supplier_id: p.supplierId,
    p_payment_date: p.paymentDate,
    p_currency: p.currency,
    p_amount: p.amount,
    p_amount_inr: p.currency === "INR" ? p.amount : p.amountInr,
    p_method: p.method,
    p_reference: p.reference,
    p_order_id: p.orderId as string,
    p_notes: p.notes,
    p_allocations: p.allocations,
  });
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  return { ok: true, id: data as string };
}

export async function applySupplyPayment(paymentId: string, billId: string, amount: number): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("apply_supply_payment", { p_payment_id: paymentId, p_bill_id: billId, p_amount: amount });
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  return { ok: true };
}

export async function cancelSupplyPayment(paymentId: string, reason: string): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_supply_payment", { p_payment_id: paymentId, p_reason: reason });
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  return { ok: true };
}
