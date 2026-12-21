import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getBusinessSettings } from "@/lib/business";
import { Tabs } from "@/components/tabs";
import { printerOrderIds } from "./order-kind";

export default async function SupplyLayout({ children }: { children: React.ReactNode }) {
  const { profile } = await requireRole("super_admin", "manager", "warehouse");
  if (!(await getBusinessSettings()).supplyChain) notFound();
  const supabase = await createClient();
  const isWarehouse = profile.role === "warehouse";
  // Printer orders are counted under Packaging (0075).
  const printerIds = await printerOrderIds();
  let approveQ = supabase.from("supply_orders").select("id", { count: "exact", head: true }).eq("status", "pending_approval");
  if (printerIds.length) approveQ = approveQ.not("id", "in", `(${printerIds.join(",")})`);
  const [{ count: toApprove }, { count: toQc }, { count: onTheWay }, { count: trucks }] = await Promise.all([
    approveQ,
    supabase.from("goods_receipt_lines").select("id", { count: "exact", head: true }).eq("qc_status", "pending"),
    supabase.from("shipments").select("id", { count: "exact", head: true }).in("status", ["in_transit", "at_port", "cleared"]),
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
          { href: "/supply/transfers", label: "Transfers", count: trucks ?? 0 },
        ] : [
          { href: "/supply/orders", label: "Purchase orders", count: toApprove ?? 0, exact: true },
          { href: "/supply/orders/new", label: "New order" },
          { href: "/supply/quotations", label: "Quotations" },
          { href: "/supply/shipments", label: "Shipments", count: onTheWay ?? 0 },
          { href: "/supply/receiving", label: "Receiving & QC", count: toQc ?? 0 },
          { href: "/supply/batches", label: "Batches" },
          { href: "/supply/money", label: "Bills & payments" },
          { href: "/supply/transfers", label: "Transfers", count: trucks ?? 0 },
          { href: "/supply/costing", label: "Costing" },
        ]}
      />
      {children}
    </>
  );
}
