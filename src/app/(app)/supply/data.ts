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
