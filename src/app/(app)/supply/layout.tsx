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
  const [{ count: toApprove }, { count: toQc }] = await Promise.all([
    supabase.from("supply_orders").select("id", { count: "exact", head: true }).eq("status", "pending_approval"),
    supabase.from("goods_receipt_lines").select("id", { count: "exact", head: true }).eq("qc_status", "pending"),
  ]);
  return (
    <>
      <h1 className="mb-4 text-xl font-semibold tracking-tight sm:text-2xl">Supply chain</h1>
      <Tabs
        items={isWarehouse ? [
          { href: "/supply/orders", label: "Purchase orders" },
          { href: "/supply/receiving", label: "Receiving & QC", count: toQc ?? 0 },
          { href: "/supply/batches", label: "Batches" },
        ] : [
          { href: "/supply/orders", label: "Purchase orders", count: toApprove ?? 0, exact: true },
          { href: "/supply/orders/new", label: "New order" },
          { href: "/supply/receiving", label: "Receiving & QC", count: toQc ?? 0 },
          { href: "/supply/batches", label: "Batches" },
        ]}
      />
      {children}
    </>
  );
}
