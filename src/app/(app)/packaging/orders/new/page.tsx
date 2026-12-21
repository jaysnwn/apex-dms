import type { Metadata } from "next";
import NewSupplyOrderPage from "../../../supply/orders/new/page";

export const metadata: Metadata = { title: "New printer order" };

export default function NewPrinterOrderPage(props: { searchParams: Promise<{ packaging?: string; quote?: string }> }) {
  return <NewSupplyOrderPage {...props} section="packaging" />;
}
