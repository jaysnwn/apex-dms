import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { ShipmentBuilder } from "../../../shipment-builder";
import { shipmentOptions } from "../../../data";

export const metadata: Metadata = { title: "Edit shipment" };

export default async function EditShipmentPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole("super_admin", "manager");
  const { id } = await params;
  const supabase = await createClient();
  const { data: s } = await supabase.from("shipments").select("*").eq("id", id).maybeSingle();
  if (!s) notFound();
  if (s.status === "cancelled" || s.costs_final) redirect(`/supply/shipments/${id}`);
  const [options, { data: lines }, { count: receipts }] = await Promise.all([
    shipmentOptions(id),
    supabase.from("shipment_lines").select("order_line_id, qty, weight_kg, volume_cbm").eq("shipment_id", id),
    supabase.from("goods_receipts").select("id", { count: "exact", head: true }).eq("shipment_id", id),
  ]);
  return (
    <ShipmentBuilder
      {...options}
      locked={(receipts ?? 0) > 0}
      initial={{
        shipmentId: s.id,
        mode: s.mode as "sea" | "air" | "courier" | "road",
        forwarderId: s.forwarder_id,
        blNo: s.bl_no ?? "",
        containerNo: s.container_no ?? "",
        originPort: s.origin_port ?? "",
        destinationPort: s.destination_port ?? "",
        etd: s.etd,
        eta: s.eta,
        boeNo: s.boe_no ?? "",
        boeDate: s.boe_date,
        notes: s.notes ?? "",
        lines: (lines ?? []).map((l) => ({
          order_line_id: l.order_line_id, qty: Number(l.qty),
          weight_kg: l.weight_kg != null ? Number(l.weight_kg) : null, volume_cbm: l.volume_cbm != null ? Number(l.volume_cbm) : null,
        })),
      }}
    />
  );
}
