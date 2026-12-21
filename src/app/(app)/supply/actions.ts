"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/actions";
import { searchSource, searchWords } from "@/lib/search-words";
import { removeMedia } from "@/lib/media";
import type { PostgrestError } from "@supabase/supabase-js";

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

// kind: "import" leaves packaging pieces out (they are ordered from Packaging, by a
// Super Admin); "packaging" finds only packaging pieces (printer orders).
export async function searchSupplyProducts(q: string, kind: "any" | "import" | "packaging" = "any"): Promise<SupplyProduct[]> {
  await requireRole(...(kind === "packaging" ? (["super_admin"] as const) : OFFICE));
  const supabase = await createClient();
  let query = searchSource(supabase, "products", "search_products", searchWords(q))
    .select("id, name, sku, unit_code, item_type, purchase_cost, brands!inner(supply_chain)")
    .eq("is_active", true)
    .eq("brands.supply_chain", true);
  if (kind === "packaging") query = query.eq("item_type", "packaging");
  if (kind === "import") query = query.or("item_type.is.null,item_type.neq.packaging");
  const { data } = await query.order("name").limit(15);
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

// ---------------------------------------------------------------------------
// Packaging development (0064)
// ---------------------------------------------------------------------------
function done(error: PostgrestError | null, id?: unknown): Result {
  if (error) return { error: dbError(error) };
  revalidatePath("/supply");
  revalidatePath("/packaging", "layout");
  revalidatePath("/command");
  return { ok: true, id: (id as string | undefined) ?? undefined };
}

export type PackagingProjectInput = { projectId: string | null; productId: string; name: string; brief: string; targetDate: string | null; notes: string };

export async function savePackagingProject(p: PackagingProjectInput): Promise<Result> {
await requireRole("super_admin");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_packaging_project", {
    p_project_id: p.projectId as string, p_product_id: p.productId, p_name: p.name, p_brief: p.brief,
    p_target_date: p.targetDate as string, p_notes: p.notes,
  });
  return done(error, data);
}

export async function setPackagingProjectStatus(projectId: string, status: string, note?: string): Promise<Result> {
await requireRole("super_admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_packaging_project_status", { p_project_id: projectId, p_status: status, p_note: note ?? (null as unknown as string) });
  return done(error);
}

export type PackagingSpecs = {
  length_mm: string; width_mm: string; height_mm: string; material: string; gsm: string;
  printing: string; finish: string; print_text: string; spec_notes: string;
};
export type PackagingItemInput = {
  itemId: string | null; projectId: string; kind: string; name: string; qtyPerUnit: number; productId: string | null; specs: PackagingSpecs;
};

export async function savePackagingItem(i: PackagingItemInput): Promise<Result> {
await requireRole("super_admin");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_packaging_item", {
    p_item_id: i.itemId as string, p_project_id: i.projectId, p_kind: i.kind, p_name: i.name, p_qty_per_unit: i.qtyPerUnit,
    p_product_id: i.productId as string, p_specs: i.specs,
  });
  if (!error) revalidatePath("/products");
  return done(error, data);
}

export async function setPackagingItemStatus(itemId: string, status: "active" | "dropped", note?: string): Promise<Result> {
await requireRole("super_admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_packaging_item_status", { p_item_id: itemId, p_status: status, p_note: note ?? (null as unknown as string) });
  return done(error);
}

export async function newPackagingVersion(itemId: string, summary: string): Promise<Result> {
await requireRole("super_admin");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("new_packaging_version", { p_item_id: itemId, p_summary: summary });
  return done(error, data);
}

export async function movePackagingVersion(versionId: string, action: "submit" | "withdraw" | "approve" | "changes" | "discard", note?: string): Promise<Result> {
await requireRole("super_admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("move_packaging_version", { p_version_id: versionId, p_action: action, p_note: note ?? (null as unknown as string) });
  return done(error);
}

export type PackagingFileInput = {
  itemId: string; versionId: string | null; sampleId: string | null; kind: string; path: string; name: string; type: string; size: number;
};

// The file is already on Cloudinary (uploaded from the browser with a ticket
// for this exact path); this records it. If the record is refused, the file is
// removed again.
export async function addPackagingFile(f: PackagingFileInput): Promise<Result> {
  const { tenant } = await requireRole("super_admin");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_packaging_file", {
    p_item_id: f.itemId, p_version_id: f.versionId as string, p_sample_id: f.sampleId as string, p_kind: f.kind,
    p_path: f.path, p_file_name: f.name, p_content_type: f.type || (null as unknown as string), p_size_bytes: f.size,
  });
  if (error && f.path.startsWith(`${tenant.id}/${f.itemId}/`)) {
    // only a file this upload made: never one another record already holds
    const { count } = await supabase.from("packaging_files").select("id", { count: "exact", head: true }).eq("path", f.path);
    if (count === 0) await removeMedia("packaging-files", f.path);
  }
  return done(error, data);
}

export async function removePackagingFile(fileId: string): Promise<Result> {
await requireRole("super_admin");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("remove_packaging_file", { p_file_id: fileId });
  if (!error) await removeMedia("packaging-files", data as string);
  return done(error);
}

export type PackagingQuoteInput = {
  quoteId: string | null; itemId: string; supplierId: string; quoteDate: string; currency: string; qty: number; unitPrice: number;
  moq: number | null; leadDays: number | null; validUntil: string | null; notes: string;
};

export async function savePackagingQuote(q: PackagingQuoteInput): Promise<Result> {
await requireRole("super_admin");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_packaging_quote", {
    p_quote_id: q.quoteId as string, p_item_id: q.itemId, p_supplier_id: q.supplierId, p_quote_date: q.quoteDate, p_currency: q.currency,
    p_qty: q.qty, p_unit_price: q.unitPrice, p_moq: q.moq as number, p_lead_days: q.leadDays as number,
    p_valid_until: q.validUntil as string, p_notes: q.notes,
  });
  return done(error, data);
}

export async function choosePackagingQuote(quoteId: string, chosen: boolean): Promise<Result> {
await requireRole("super_admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("choose_packaging_quote", { p_quote_id: quoteId, p_chosen: chosen });
  return done(error);
}

export async function deletePackagingQuote(quoteId: string): Promise<Result> {
await requireRole("super_admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_packaging_quote", { p_quote_id: quoteId });
  return done(error);
}

export type PackagingSampleInput = {
  sampleId: string | null; itemId: string; versionId: string; kind: string; supplierId: string | null; receivedOn: string | null; notes: string;
};

export async function savePackagingSample(s: PackagingSampleInput): Promise<Result> {
await requireRole("super_admin");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_packaging_sample", {
    p_sample_id: s.sampleId as string, p_item_id: s.itemId, p_version_id: s.versionId, p_kind: s.kind,
    p_supplier_id: s.supplierId as string, p_received_on: s.receivedOn as string, p_notes: s.notes,
  });
  return done(error, data);
}

export async function decidePackagingSample(sampleId: string, result: "approved" | "rejected" | "pending", note?: string): Promise<Result> {
await requireRole("super_admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("decide_packaging_sample", { p_sample_id: sampleId, p_result: result, p_note: note ?? (null as unknown as string) });
  return done(error);
}

export async function packagingComment(projectId: string | null, itemId: string | null, versionId: string | null, note: string): Promise<Result> {
  await requireRole("super_admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("packaging_comment", {
    p_project_id: projectId as string, p_item_id: itemId as string, p_version_id: versionId as string, p_note: note,
  });
  return done(error);
}

// ---------------------------------------------------------------------------
// Product costing: BOM, planning sheet, packing jobs, transfers (0065)
// ---------------------------------------------------------------------------
export async function saveBom(productId: string, lines: { componentId: string; qtyPerUnit: number; notes?: string }[]): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_bom", {
    p_product_id: productId,
    p_lines: lines.map((l) => ({ component_id: l.componentId, qty_per_unit: l.qtyPerUnit, notes: l.notes ?? "" })),
  });
  return done(error);
}

export type CostingInput = {
  productId: string; currency: string; unitPrice: number | null; rate: number | null; importPerUnit: number | null;
  labourPerUnit: number | null; freightPerUnit: number | null; marginPct: number | null; notes: string;
};

export async function saveProductCosting(c: CostingInput): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_product_costing", {
    p_product_id: c.productId, p_currency: c.currency, p_unit_price: c.unitPrice as number, p_rate: c.rate as number,
    p_import_per_unit: c.importPerUnit as number, p_labour_per_unit: c.labourPerUnit as number,
    p_freight_per_unit: c.freightPerUnit as number, p_margin_pct: c.marginPct as number, p_notes: c.notes,
  });
  return done(error);
}

export async function applyCostingPrice(productId: string, cost: number, marginPct: number): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("apply_costing_price", { p_product_id: productId, p_cost: cost, p_margin_pct: marginPct });
  if (!error) revalidatePath("/products");
  return done(error);
}

export async function addCostExpenseCategories(): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_cost_expense_categories");
  if (!error) revalidatePath("/expenses/categories");
  return done(error);
}

export async function recordPacking(p: { productId: string; warehouseId: string; packedOn: string; qty: number; labourPerUnit: number | null; notes: string }): Promise<Result> {
  await requireRole("super_admin");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_packing", {
    p_product_id: p.productId, p_warehouse_id: p.warehouseId, p_packed_on: p.packedOn, p_qty: p.qty,
    p_labour_per_unit: p.labourPerUnit as number, p_notes: p.notes,
  });
  if (!error) { revalidatePath("/stock"); revalidatePath("/products"); }
  return done(error, data);
}

export async function cancelPacking(jobId: string, reason: string): Promise<Result> {
await requireRole("super_admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_packing", { p_job_id: jobId, p_reason: reason });
  if (!error) revalidatePath("/stock");
  return done(error);
}

export type TransferInput = {
  fromId: string; toId: string; sentOn: string; transporter: string; vehicle: string; lrNo: string; notes: string;
  lines: { batchId: string; qty: number; cartons: number }[];
};

export async function sendTransfer(t: TransferInput): Promise<Result> {
  await requireRole(...FLOOR);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("send_transfer", {
    p_from: t.fromId, p_to: t.toId, p_sent_on: t.sentOn, p_transporter: t.transporter, p_vehicle: t.vehicle, p_lr_no: t.lrNo,
    p_notes: t.notes, p_lines: t.lines.map((l) => ({ batch_id: l.batchId, qty: l.qty, cartons: l.cartons })),
  });
  if (!error) revalidatePath("/stock");
  return done(error, data);
}

export async function receiveTransfer(transferId: string, receivedOn: string, lines: { lineId: string; received: number; damaged: number }[]): Promise<Result> {
  await requireRole(...FLOOR);
  const supabase = await createClient();
  const { error } = await supabase.rpc("receive_transfer", {
    p_transfer_id: transferId, p_received_on: receivedOn,
    p_lines: lines.map((l) => ({ line_id: l.lineId, received: l.received, damaged: l.damaged })),
  });
  if (!error) { revalidatePath("/stock"); revalidatePath("/products"); }
  return done(error);
}

export async function setTransferFreight(transferId: string, amount: number, vendorId: string | null, billNo: string): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_transfer_freight", {
    p_transfer_id: transferId, p_amount: amount, p_vendor_id: vendorId as string, p_bill_no: billNo,
  });
  if (!error) revalidatePath("/products");
  return done(error);
}

export async function cancelTransfer(transferId: string, reason: string): Promise<Result> {
  await requireRole(...FLOOR);
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_transfer", { p_transfer_id: transferId, p_reason: reason });
  if (!error) revalidatePath("/stock");
  return done(error);
}

// ---------------------------------------------------------------------------
// Supplier quotations (0067)
// ---------------------------------------------------------------------------
export async function saveRfq(r: { rfqId: string | null; productId: string; qty: number; neededBy: string | null; notes: string }): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_rfq", {
    p_rfq_id: r.rfqId as string, p_product_id: r.productId, p_qty: r.qty, p_needed_by: r.neededBy as string, p_notes: r.notes,
  });
  return done(error, data);
}

export type RfqQuoteInput = {
  quoteId: string | null; rfqId: string; supplierId: string; quoteDate: string; currency: string; unitPrice: number;
  moq: number | null; leadDays: number | null; validUntil: string | null; terms: string; notes: string;
};

export async function saveRfqQuote(q: RfqQuoteInput): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_rfq_quote", {
    p_quote_id: q.quoteId as string, p_rfq_id: q.rfqId, p_supplier_id: q.supplierId, p_quote_date: q.quoteDate, p_currency: q.currency,
    p_unit_price: q.unitPrice, p_moq: q.moq as number, p_lead_days: q.leadDays as number, p_valid_until: q.validUntil as string,
    p_terms: q.terms, p_notes: q.notes,
  });
  return done(error, data);
}

export async function deleteRfqQuote(quoteId: string): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_rfq_quote", { p_quote_id: quoteId });
  return done(error);
}

export async function awardRfq(rfqId: string, quoteId: string | null): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("award_rfq", { p_rfq_id: rfqId, p_quote_id: quoteId as string });
  return done(error);
}

export async function cancelRfq(rfqId: string, reason: string): Promise<Result> {
  await requireRole(...OFFICE);
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_rfq", { p_rfq_id: rfqId, p_reason: reason });
  return done(error);
}
