import type { Metadata } from "next";
import { OrderNewView } from "@/app/(app)/supply/order-views/order-new";

export const metadata: Metadata = { title: "New printer order" };

export default function Page(props: { searchParams: Promise<{ packaging?: string; quote?: string }> }) {
  return <OrderNewView {...props} section="packaging" />;
}
