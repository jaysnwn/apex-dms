import type { Metadata } from "next";
import { OrderReceiveView } from "@/app/(app)/supply/order-views/order-receive";

export const metadata: Metadata = { title: "Receive printer's delivery" };

export default function Page(props: { params: Promise<{ id: string }>; searchParams: Promise<{ shipment?: string }> }) {
  return <OrderReceiveView {...props} section="packaging" />;
}
