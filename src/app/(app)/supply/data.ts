import "server-only";

import { createClient } from "@/lib/supabase/server";

export type OrderSupplier = { id: string; name: string; currency: string | null; country: string | null; lead_days: number };
export type OrderWarehouse = { id: string; name: string; site: string | null; purpose: string | null };

// What the purchase order form needs: suppliers, where goods are received, last rates.
export async function orderOptions() {
  const supabase = await createClient();
  const [{ data: suppliers }, { data: warehouses }, { data: rates }] = await Promise.all([
    supabase.from("suppliers").select("id, name, currency, country, lead_days").eq("is_active", true).order("name"),
    supabase.from("warehouses").select("id, name, site, purpose").eq("is_active", true).in("purpose", ["qc_hold", "receiving"]).order("name"),
    supabase.from("exchange_rates").select("currency, rate, rate_date, source").order("rate_date", { ascending: false }).limit(20),
  ]);
  const lastRate: Record<string, { rate: number; date: string; source: string | null }> = {};
  for (const r of rates ?? []) {
    if (!lastRate[r.currency]) lastRate[r.currency] = { rate: Number(r.rate), date: r.rate_date, source: r.source };
  }
  return {
    suppliers: (suppliers ?? []).map((s) => ({ ...s, lead_days: Number(s.lead_days) })) as OrderSupplier[],
    warehouses: (warehouses ?? []) as OrderWarehouse[],
    lastRate,
  };
}

// Warehouses accepted units can go to after QC: saleable or packing / production.
export async function qcTargets() {
  const supabase = await createClient();
  const { data } = await supabase.from("warehouses").select("id, name, site, purpose").eq("is_active", true)
    .or("purpose.is.null,purpose.eq.production").order("name");
  return (data ?? []) as OrderWarehouse[];
}

// ---------------------------------------------------------------------------
// Shipments (0057)
// ---------------------------------------------------------------------------
export type ShipFrom = {
  orderLineId: string;
  orderId: string;
  poNo: string;
  supplierName: string;
  currency: string;
  goodsUnit: number;
  name: string;
  sku: string;
  unit: string;
  ordered: number;
  open: number;
};

const RECEIVABLE = ["approved", "ordered", "in_production", "ready", "partly_received"];

// PO lines that can go on a shipment, with what is still to ship (not on
// another shipment, not received without one). Lines already on this shipment
// are included whatever their order's status.
export async function shipmentOptions(shipmentId: string | null) {
  const supabase = await createClient();
  const [{ data: suppliers }, { data: openLines }, { data: onShips }, { data: plain }, { data: mine }] = await Promise.all([
    supabase.from("suppliers").select("id, name, supplier_kind").eq("is_active", true).order("name"),
    supabase.from("supply_order_lines")
      .select("id, order_id, qty, unit_price, products(name, sku, unit_code), supply_orders!inner(po_no, status, currency, exchange_rate, suppliers(name))")
      .in("supply_orders.status", RECEIVABLE).order("line_no").limit(1000),
    supabase.from("shipment_lines").select("order_line_id, qty, shipment_id, shipments!inner(status)").neq("shipments.status", "cancelled").limit(5000),
    supabase.from("goods_receipt_lines").select("order_line_id, received_qty, short_qty, goods_receipts!inner(shipment_id)").is("goods_receipts.shipment_id", null).limit(5000),
    shipmentId
      ? supabase.from("shipment_lines")
          .select("order_line_id, supply_order_lines(id, order_id, qty, unit_price, products(name, sku, unit_code), supply_orders(po_no, status, currency, exchange_rate, suppliers(name)))")
          .eq("shipment_id", shipmentId)
      : Promise.resolve({ data: [] as never[] }),
  ]);
  const shippedElsewhere = new Map<string, number>();
  for (const l of onShips ?? []) {
    if (l.shipment_id === shipmentId) continue;
    shippedElsewhere.set(l.order_line_id, (shippedElsewhere.get(l.order_line_id) ?? 0) + Number(l.qty));
  }
  const receivedPlain = new Map<string, number>();
  for (const l of plain ?? []) receivedPlain.set(l.order_line_id, (receivedPlain.get(l.order_line_id) ?? 0) + Number(l.received_qty) + Number(l.short_qty));

  type Raw = { id: string; order_id: string; qty: number; unit_price: number; products: unknown; supply_orders: unknown };
  const rows: Raw[] = [...(openLines ?? []) as unknown as Raw[]];
  for (const m of (mine ?? []) as unknown as { supply_order_lines: Raw }[]) {
    if (m.supply_order_lines && !rows.some((r) => r.id === m.supply_order_lines.id)) rows.push(m.supply_order_lines);
  }
  const lines: ShipFrom[] = rows.map((r) => {
    const p = r.products as { name: string; sku: string; unit_code: string };
    const o = r.supply_orders as { po_no: string; currency: string; exchange_rate: number | null; suppliers: { name: string } };
    const rate = o.currency === "INR" ? 1 : Number(o.exchange_rate ?? 0);
    return {
      orderLineId: r.id, orderId: r.order_id, poNo: o.po_no, supplierName: o.suppliers?.name ?? "", currency: o.currency,
      goodsUnit: Math.round(Number(r.unit_price) * rate * 10000) / 10000,
      name: p.name, sku: p.sku, unit: p.unit_code, ordered: Number(r.qty),
      open: Math.max(0, Number(r.qty) - (shippedElsewhere.get(r.id) ?? 0) - (receivedPlain.get(r.id) ?? 0)),
    };
  }).sort((a, b) => a.poNo.localeCompare(b.poNo));

  return {
    forwarders: (suppliers ?? []).map((s) => ({ id: s.id as string, name: s.name as string, kind: (s.supplier_kind as string | null) ?? null })),
    lines,
  };
}

// ---------------------------------------------------------------------------
// Supplier bills and payments (0058)
// ---------------------------------------------------------------------------
export type BillOrder = { id: string; poNo: string; supplierId: string; supplierName: string; currency: string; rate: number; totalFc: number; billedFc: number };
export type BillCost = { id: string; costType: string; vendorId: string | null; currency: string; amountFc: number; rate: number | null; isEstimate: boolean };
export type BillShipment = { id: string; no: string; forwarderId: string | null; costs: BillCost[] };
export type MoneySupplier = { id: string; name: string; currency: string | null; creditDays: number; kind: string | null };

export async function lastRates() {
  const supabase = await createClient();
  const { data } = await supabase.from("exchange_rates").select("currency, rate, rate_date").order("rate_date", { ascending: false }).limit(20);
  const out: Record<string, number> = {};
  for (const r of data ?? []) if (!out[r.currency]) out[r.currency] = Number(r.rate);
  return out;
}

export async function moneySuppliers() {
  const supabase = await createClient();
  const { data } = await supabase.from("suppliers").select("id, name, currency, credit_days, supplier_kind").eq("is_active", true).order("name");
  return (data ?? []).map((s) => ({ id: s.id, name: s.name, currency: s.currency, creditDays: Number(s.credit_days), kind: s.supplier_kind })) as MoneySupplier[];
}

// Purchase orders that can be billed / paid in advance, with what is billed so far.
export async function billableOrders() {
  const supabase = await createClient();
  const [{ data: orders }, { data: bills }] = await Promise.all([
    supabase.from("supply_orders").select("id, po_no, supplier_id, currency, exchange_rate, total_fc, suppliers(name)")
      .not("status", "in", "(draft,pending_approval,cancelled)").order("order_date", { ascending: false }).limit(300),
    supabase.from("supply_bills").select("order_id, amount_fc").eq("kind", "goods").eq("status", "open"),
  ]);
  const billed = new Map<string, number>();
  for (const b of bills ?? []) if (b.order_id) billed.set(b.order_id, (billed.get(b.order_id) ?? 0) + Number(b.amount_fc));
  return (orders ?? []).map((o) => ({
    id: o.id, poNo: o.po_no, supplierId: o.supplier_id, supplierName: (o.suppliers as unknown as { name: string }).name,
    currency: o.currency, rate: o.currency === "INR" ? 1 : Number(o.exchange_rate ?? 0), totalFc: Number(o.total_fc), billedFc: billed.get(o.id) ?? 0,
  })) as BillOrder[];
}

// Shipments with cost lines not yet on a bill.
export async function billableShipments() {
  const supabase = await createClient();
  const { data } = await supabase.from("shipments")
    .select("id, shipment_no, forwarder_id, shipment_costs(id, cost_type, vendor_id, currency, amount_fc, exchange_rate, is_estimate, supply_bill_id)")
    .neq("status", "cancelled").order("created_at", { ascending: false }).limit(200);
  return (data ?? []).map((s) => ({
    id: s.id, no: s.shipment_no, forwarderId: s.forwarder_id,
    costs: ((s.shipment_costs as unknown as { id: string; cost_type: string; vendor_id: string | null; currency: string; amount_fc: number; exchange_rate: number | null; is_estimate: boolean; supply_bill_id: string | null }[]) ?? [])
      .filter((c) => !c.supply_bill_id)
      .map((c) => ({ id: c.id, costType: c.cost_type, vendorId: c.vendor_id, currency: c.currency, amountFc: Number(c.amount_fc), rate: c.exchange_rate != null ? Number(c.exchange_rate) : null, isEstimate: c.is_estimate })),
  })).filter((s) => s.costs.length > 0) as BillShipment[];
}
