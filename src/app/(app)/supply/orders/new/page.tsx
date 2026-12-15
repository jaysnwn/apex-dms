import Link from "next/link";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { Alert } from "@/components/ui";
import { OrderBuilder } from "../../order-builder";
import { orderOptions } from "../../data";

export const metadata: Metadata = { title: "New purchase order" };

export default async function NewSupplyOrderPage() {
  await requireRole("super_admin", "manager");
  const options = await orderOptions();
  if (options.suppliers.length === 0) {
    return <Alert tone="amber">Add a supplier first. <Link href="/purchases/suppliers/new" className="font-semibold underline">New supplier</Link></Alert>;
  }
  return <OrderBuilder {...options} />;
}
