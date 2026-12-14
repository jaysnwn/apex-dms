import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { BillForm } from "../../bill-form";
import { billableOrders, billableShipments, lastRates, moneySuppliers } from "../../../data";

export const metadata: Metadata = { title: "New supplier bill" };

export default async function NewSupplyBillPage({ searchParams }: { searchParams: Promise<{ order?: string; shipment?: string }> }) {
  await requireRole("super_admin", "manager");
  const sp = await searchParams;
  const [suppliers, orders, shipments, lastRate] = await Promise.all([moneySuppliers(), billableOrders(), billableShipments(), lastRates()]);
  const kind = sp.shipment ? "service" : sp.order ? "goods" : "goods";
  return (
    <BillForm
      suppliers={suppliers}
      orders={orders}
      shipments={shipments}
      lastRate={lastRate}
      initial={{ kind, orderId: sp.order ?? null, shipmentId: sp.shipment ?? null }}
    />
  );
}
