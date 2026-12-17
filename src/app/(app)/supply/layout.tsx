import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getBusinessSettings } from "@/lib/business";
import { Tabs } from "@/components/tabs";

export default async function SupplyLayout({ children }: { children: React.ReactNode }) {
  const { profile } = await requireRole("super_admin", "manager", "warehouse");
  if (!(await getBusinessSettings()).supplyChain) notFound();
  const supabase = await createClient();
  const isWarehouse = profile.role === "warehouse";
  const [{ count: toApprove }, { count: toQc }, { count: onTheWay }, { count: toReview }, { count: trucks }] = await Promise.all([
    supabase.from("supply_orders").select("id", { count: "exact", head: true }).eq("status", "pending_approval"),
    supabase.from("goods_receipt_lines").select("id", { count: "exact", head: true }).eq("qc_status", "pending"),
    supabase.from("shipments").select("id", { count: "exact", head: true }).in("status", ["in_transit", "at_port", "cleared"]),
    supabase.from("packaging_versions").select("id", { count: "exact", head: true }).eq("status", "in_review"),
    supabase.from("stock_transfers").select("id", { count: "exact", head: true }).eq("status", "in_transit"),
  ]);
  return (
    <>
      <h1 className="mb-4 text-xl font-semibold tracking-tight sm:text-2xl">Supply chain</h1>
      <Tabs
        items={isWarehouse ? [
          { href: "/supply/orders", label: "Purchase orders" },
          { href: "/supply/shipments", label: "Shipments", count: onTheWay ?? 0 },
          { href: "/supply/receiving", label: "Receiving & QC", count: toQc ?? 0 },
          { href: "/supply/batches", label: "Batches" },
          { href: "/supply/packaging", label: "Packaging" },
          { href: "/supply/packing", label: "Packing" },
          { href: "/supply/transfers", label: "Transfers", count: trucks ?? 0 },
        ] : [
          { href: "/supply/orders", label: "Purchase orders", count: toApprove ?? 0, exact: true },
          { href: "/supply/orders/new", label: "New order" },
          { href: "/supply/quotations", label: "Quotations" },
          { href: "/supply/shipments", label: "Shipments", count: onTheWay ?? 0 },
          { href: "/supply/receiving", label: "Receiving & QC", count: toQc ?? 0 },
          { href: "/supply/batches", label: "Batches" },
          { href: "/supply/money", label: "Bills & payments" },
          { href: "/supply/packaging", label: "Packaging", count: toReview ?? 0 },
          { href: "/supply/packing", label: "Packing" },
          { href: "/supply/transfers", label: "Transfers", count: trucks ?? 0 },
          { href: "/supply/costing", label: "Costing" },
        ]}
      />
      {children}
    </>
  );
}
