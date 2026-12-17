import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Tabs } from "@/components/tabs";
import { allRows } from "@/lib/all-rows";

export default async function PurchasesLayout({ children }: { children: React.ReactNode }) {
  const { profile } = await requireRole("super_admin", "manager", "billing", "warehouse");
  const supabase = await createClient();
  const isWarehouse = profile.role === "warehouse";
  const { data: toReceive } = await allRows(() => supabase.from("purchase_receipts").select("purchase_id").eq("status", "ordered").order("purchase_id").order("line_no"));
  const pending = new Set((toReceive ?? []).map((r) => r.purchase_id as string)).size;
  // Invoices from our other businesses not yet made into a purchase.
  const { data: group } = isWarehouse ? { data: [] } : await supabase.rpc("group_invoices");
  const groupOpen = (group ?? []).filter((g) => g.status === "issued" && (!g.purchase_id || g.purchase_status === "cancelled")).length;
  return (
    <>
      <h1 className="mb-4 text-xl font-semibold tracking-tight sm:text-2xl">Purchases</h1>
      <Tabs
        items={isWarehouse ? [
          { href: "/purchases/receive", label: "Goods to receive", count: pending },
        ] : [
          { href: "/purchases/reorder", label: "Reorder list" },
          { href: "/purchases/new", label: "New purchase" },
          { href: "/purchases/orders", label: "Orders to receive", count: pending },
          ...((group ?? []).length > 0 ? [{ href: "/purchases/group", label: "From our businesses", count: groupOpen }] : []),
          { href: "/purchases/bills", label: "Supplier bills" },
          { href: "/purchases/payments", label: "Supplier payments" },
          { href: "/purchases/payables", label: "Payables" },
          { href: "/purchases/suppliers", label: "Suppliers" },
        ]}
      />
      {children}
    </>
  );
}
