import type { Metadata } from "next";
import { OrderEditView } from "@/app/(app)/supply/order-views/order-edit";

export const metadata: Metadata = { title: "Edit printer order" };

export default function Page(props: { params: Promise<{ id: string }> }) {
  return <OrderEditView {...props} section="packaging" />;
}
