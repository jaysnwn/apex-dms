import Link from "next/link";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Alert } from "@/components/ui";
import { OrderBuilder } from "../../order-builder";
import { orderOptions } from "../../data";

export const metadata: Metadata = { title: "New purchase order" };

// ?packaging=<piece>: start from a packaging piece — its product, and the chosen
// quote's printer, currency, quantity and price. The line carries the approved
// design when saved.
export default async function NewSupplyOrderPage({ searchParams }: { searchParams: Promise<{ packaging?: string }> }) {
  await requireRole("super_admin", "manager");
  const sp = await searchParams;
  const options = await orderOptions();
  if (options.suppliers.length === 0) {
    return <Alert tone="amber">Add a supplier first. <Link href="/purchases/suppliers/new" className="font-semibold underline">New supplier</Link></Alert>;
  }
  let preset: Parameters<typeof OrderBuilder>[0]["preset"];
  let note: string | null = null;
  if (sp.packaging) {
    const supabase = await createClient();
    const [{ data: piece }, { data: quote }] = await Promise.all([
      supabase.from("packaging_item_status").select("item_id, name, approved_version_no, product_id").eq("item_id", sp.packaging).maybeSingle(),
      supabase.from("packaging_quotes").select("supplier_id, currency, qty, unit_price").eq("item_id", sp.packaging).eq("is_chosen", true).maybeSingle(),
    ]);
    if (piece?.product_id && piece.approved_version_no) {
      const { data: p } = await supabase.from("products").select("id, name, sku, unit_code, item_type, purchase_cost").eq("id", piece.product_id).maybeSingle();
      if (p) {
        const supplierOk = quote && options.suppliers.some((s) => s.id === quote.supplier_id);
        preset = {
          supplierId: supplierOk ? quote.supplier_id : "",
          currency: (quote?.currency as "INR" | "CNY" | "USD") ?? "INR",
          lines: [{ product: { ...p, purchase_cost: Number(p.purchase_cost) }, qty: quote ? Number(quote.qty) : 1, price: quote ? Number(quote.unit_price) : 0, supplierCode: "" }],
          notes: `Print design v${piece.approved_version_no} of ${piece.name}.`,
        };
        note = `${piece.name}: approved design v${piece.approved_version_no}${quote ? ", from the chosen quote" : " (no quote chosen yet: enter the printer and price)"}.`;
      }
    }
  }
  return (
    <>
      {note && <div className="mb-4"><Alert tone="blue">{note} The order line carries this design.</Alert></div>}
      <OrderBuilder {...options} preset={preset} />
    </>
  );
}
