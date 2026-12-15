import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { ShipmentBuilder } from "../../shipment-builder";
import { shipmentOptions } from "../../data";

export const metadata: Metadata = { title: "New shipment" };

export default async function NewShipmentPage() {
  await requireRole("super_admin", "manager");
  return <ShipmentBuilder {...(await shipmentOptions(null))} />;
}
