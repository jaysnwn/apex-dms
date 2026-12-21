import type { Metadata } from "next";
import ReceiveSupplyOrderPage from "../../../../supply/orders/[id]/receive/page";

export const metadata: Metadata = { title: "Receive printer's delivery" };

export default function ReceivePrinterOrderPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ shipment?: string }> }) {
  return <ReceiveSupplyOrderPage {...props} section="packaging" />;
}
