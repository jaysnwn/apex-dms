import type { Metadata } from "next";
import EditSupplyOrderPage from "../../../../supply/orders/[id]/edit/page";

export const metadata: Metadata = { title: "Edit printer order" };

export default function EditPrinterOrderPage(props: { params: Promise<{ id: string }> }) {
  return <EditSupplyOrderPage {...props} section="packaging" />;
}
