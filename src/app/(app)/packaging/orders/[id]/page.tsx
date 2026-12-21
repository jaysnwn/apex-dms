import type { Metadata } from "next";
import { OrderView } from "@/app/(app)/supply/order-views/order-view";

export const metadata: Metadata = { title: "Printer order" };

export default function Page(props: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; received?: string }> }) {
  return <OrderView {...props} section="packaging" />;
}
