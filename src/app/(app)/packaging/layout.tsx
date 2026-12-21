import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getBusinessSettings } from "@/lib/business";
import { Tabs } from "@/components/tabs";
import { printerOrderIds } from "../supply/order-kind";

// Packaging: its own section (Jay, 21 Dec 2026), Super Admins only. Designs,
// printers and quotes, printer orders, packaging stock and packing.
export default async function PackagingLayout({ children }: { children: React.ReactNode }) {
  await requireRole("super_admin");
  if (!(await getBusinessSettings()).supplyChain) notFound();
  const supabase = await createClient();
  const printerIds = await printerOrderIds();
  const [{ count: toReview }, { count: samples }, { count: toApprove }] = await Promise.all([
    supabase.from("packaging_versions").select("id", { count: "exact", head: true }).eq("status", "in_review"),
    supabase.from("packaging_samples").select("id", { count: "exact", head: true }).eq("status", "pending"),
    printerIds.length
      ? supabase.from("supply_orders").select("id", { count: "exact", head: true }).eq("status", "pending_approval").in("id", printerIds)
      : Promise.resolve({ count: 0 }),
  ]);
  return (
    <>
      <h1 className="mb-4 text-xl font-semibold tracking-tight sm:text-2xl">Packaging</h1>
      <Tabs
        items={[
          { href: "/packaging", label: "Projects", exact: true },
          { href: "/packaging/review", label: "Designs to review", count: toReview ?? 0 },
          { href: "/packaging/quotes", label: "Printers & quotes", count: samples ?? 0 },
          { href: "/packaging/orders", label: "Orders", count: toApprove ?? 0 },
          { href: "/packaging/stock", label: "Stock" },
          { href: "/packaging/packing", label: "Packing" },
        ]}
      />
      {children}
    </>
  );
}
