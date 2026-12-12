import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { ReceiveForm } from "../../../receive-form";

export const metadata: Metadata = { title: "Receive goods" };

export default async function ReceiveSupplyOrderPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole("super_admin", "manager", "warehouse");
  const { id } = await params;
  const supabase = await createClient();
  const { data: o } = await supabase.from("supply_orders").select("id, po_no, status, warehouse_id, suppliers(name)").eq("id", id).maybeSingle();
  if (!o) notFound();
  if (!["approved", "ordered", "in_production", "ready", "partly_received"].includes(o.status)) redirect(`/supply/orders/${id}`);
  const [{ data: lines }, { data: warehouses }] = await Promise.all([
    supabase.from("supply_order_lines").select("id, line_no, qty, received_qty, short_qty, products(name, sku, unit_code)").eq("order_id", id).order("line_no"),
    supabase.from("warehouses").select("id, name, site").eq("is_active", true).in("purpose", ["qc_hold", "receiving"]).order("name"),
  ]);
  return (
    <ReceiveForm
      orderId={o.id}
      poNo={o.po_no}
      supplierName={(o.suppliers as unknown as { name: string }).name}
      defaultWarehouseId={o.warehouse_id}
      warehouses={(warehouses ?? []).map((w) => ({ id: w.id, name: w.name, site: w.site }))}
      lines={(lines ?? []).map((l) => {
        const p = l.products as unknown as { name: string; sku: string; unit_code: string };
        return { id: l.id, name: p.name, sku: p.sku, unit: p.unit_code, open: Number(l.qty) - Number(l.received_qty) - Number(l.short_qty), ordered: Number(l.qty) };
      })}
    />
  );
}
