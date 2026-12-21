import type { Metadata } from "next";
import SupplyOrderPage from "../../../supply/orders/[id]/page";

export const metadata: Metadata = { title: "Printer order" };

export default function PrinterOrderPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; received?: string }> }) {
  return <SupplyOrderPage {...props} section="packaging" />;
}
