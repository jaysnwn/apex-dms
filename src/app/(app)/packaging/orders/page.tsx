import type { Metadata } from "next";
import SupplyOrdersPage from "../../supply/orders/page";

export const metadata: Metadata = { title: "Printer orders" };

export default function PrinterOrdersPage(props: { searchParams: Promise<{ view?: string }> }) {
  return <SupplyOrdersPage {...props} section="packaging" />;
}
