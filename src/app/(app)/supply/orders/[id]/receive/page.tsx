import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { ReceiveForm, type ReceiveShipment } from "../../../receive-form";
import { isPrinterOrder, orderBase } from "../../../order-kind";

export const metadata: Metadata = { title: "Receive goods" };

export default async function ReceiveSupplyOrderPage({ params, searchParams, section }: { params: Promise<{ id: string }>; searchParams: Promise<{ shipment?: string }>; section?: "packaging" }) {
  const { profile } = section === "packaging" ? await requireRole("super_admin") : await requireRole("super_admin", "manager", "warehouse");
  const { id } = await params;
  const { shipment } = await searchParams;
  const supabase = await createClient();
  const { data: o } = await supabase.from("supply_orders").select("id, po_no, status, warehouse_id, suppliers(name)").eq("id", id).maybeSingle();
  if (!o) notFound();
  const base = orderBase(await isPrinterOrder(id), profile.role);
  if (!["approved", "ordered", "in_production", "ready", "partly_received"].includes(o.status)) redirect(`${base}/${id}`);
  if (base !== (section === "packaging" ? "/packaging/orders" : "/supply/orders")) redirect(`${base}/${id}/receive${shipment ? `?shipment=${shipment}` : ""}`);
  const [{ data: lines }, { data: warehouses }] = await Promise.all([
    supabase.from("supply_order_lines").select("id, line_no, qty, received_qty, short_qty, products(name, sku, unit_code), packaging_versions(version_no, item_id)").eq("order_id", id).order("line_no"),
    supabase.from("warehouses").select("id, name, site").eq("is_active", true).in("purpose", ["qc_hold", "receiving"]).order("name"),
  ]);
  const lineIds = (lines ?? []).map((l) => l.id);

  // Shipments still on their way that carry lines of this order, with what each still brings.
  const [{ data: onShips }, { data: shipGot }] = lineIds.length
    ? await Promise.all([
        supabase.from("shipment_lines").select("order_line_id, qty, shipment_id, shipments!inner(id, shipment_no, status, mode, container_no, bl_no)")
          .in("order_line_id", lineIds).in("shipments.status", ["planned", "in_transit", "at_port", "cleared"]),
        supabase.from("goods_receipt_lines").select("order_line_id, received_qty, short_qty, goods_receipts!inner(shipment_id)")
          .in("order_line_id", lineIds).not("goods_receipts.shipment_id", "is", null),
      ])
    : [{ data: [] }, { data: [] }];
  const done = new Map<string, number>();
  for (const g of shipGot ?? []) {
    const sid = (g.goods_receipts as unknown as { shipment_id: string }).shipment_id;
    const k = `${sid}:${g.order_line_id}`;
    done.set(k, (done.get(k) ?? 0) + Number(g.received_qty) + Number(g.short_qty));
  }
  const shipments = new Map<string, ReceiveShipment>();
  for (const l of onShips ?? []) {
    const sh = l.shipments as unknown as { id: string; shipment_no: string; mode: string; container_no: string | null; bl_no: string | null };
    const cur = shipments.get(sh.id) ?? { id: sh.id, no: sh.shipment_no, ref: sh.container_no ?? sh.bl_no ?? null, open: {} };
    cur.open[l.order_line_id] = Math.max(0, Number(l.qty) - (done.get(`${sh.id}:${l.order_line_id}`) ?? 0));
    shipments.set(sh.id, cur);
  }
  const list = [...shipments.values()].sort((a, b) => a.no.localeCompare(b.no));

  return (
    <ReceiveForm
      base={base}
      orderId={o.id}
      poNo={o.po_no}
      supplierName={(o.suppliers as unknown as { name: string }).name}
      defaultWarehouseId={o.warehouse_id}
      warehouses={(warehouses ?? []).map((w) => ({ id: w.id, name: w.name, site: w.site }))}
      shipments={list}
      defaultShipmentId={list.some((x) => x.id === shipment) ? shipment! : list.length === 1 ? list[0].id : null}
      lines={(lines ?? []).map((l) => {
        const p = l.products as unknown as { name: string; sku: string; unit_code: string };
        const pv = l.packaging_versions as unknown as { version_no: number; item_id: string } | null;
        return { id: l.id, name: p.name, sku: p.sku, unit: p.unit_code, open: Number(l.qty) - Number(l.received_qty) - Number(l.short_qty), ordered: Number(l.qty), design: pv ? { no: pv.version_no, itemId: pv.item_id } : null };
      })}
    />
  );
}
