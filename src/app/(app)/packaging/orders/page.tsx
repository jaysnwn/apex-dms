import type { Metadata } from "next";
import { OrdersListView } from "@/app/(app)/supply/order-views/orders-list";

export const metadata: Metadata = { title: "Printer orders" };

export default function Page(props: { searchParams: Promise<{ view?: string }> }) {
  return <OrdersListView {...props} section="packaging" />;
}
