import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Alert } from "@/components/ui";
import { OrderBuilder } from "../../order-builder";
import { orderOptions } from "../../data";

export const metadata: Metadata = { title: "New purchase order" };

// ?packaging=<piece>: start from a packaging piece — its product, and the chosen
// quote's printer, currency, quantity and price. The line carries the approved
// design when saved.
// ?quote=<rfq quote>: start from a supplier's quote — supplier, currency,
// quantity wanted (at least the MOQ) and price.
// section "packaging": a printer order (Packaging → Orders → New, Super Admin).
export default async function NewSupplyOrderPage({ searchParams, section }: { searchParams: Promise<{ packaging?: string; quote?: string }>; section?: "packaging" }) {
  const printer = section === "packaging";
  if (printer) await requireRole("super_admin"); else await requireRole("super_admin", "manager");
  const sp = await searchParams;
  if (sp.packaging && !printer) redirect(`/packaging/orders/new?packaging=${encodeURIComponent(sp.packaging)}`);
  const options = await orderOptions();
  if (options.suppliers.length === 0) {
    return <Alert tone="amber">Add a supplier first. <Link href="/purchases/suppliers/new" className="font-semibold underline">New supplier</Link></Alert>;
  }
  let preset: Parameters<typeof OrderBuilder>[0]["preset"];
  let note: string | null = null;
  if (printer && sp.packaging) {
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
  if (!printer && sp.quote && !preset) {
    const supabase = await createClient();
    const { data: q } = await supabase.from("rfq_quotes")
      .select("supplier_id, currency, unit_price, moq, rfqs!rfq_quotes_tenant_id_rfq_id_fkey(rfq_no, qty, products(id, name, sku, unit_code, item_type, purchase_cost))").eq("id", sp.quote).maybeSingle();
    const rfq = q?.rfqs as unknown as { rfq_no: string; qty: number; products: { id: string; name: string; sku: string; unit_code: string; item_type: string | null; purchase_cost: number } } | undefined;
    if (q && rfq) {
      const supplierOk = options.suppliers.some((s) => s.id === q.supplier_id);
      preset = {
        supplierId: supplierOk ? q.supplier_id : "",
        currency: q.currency as "INR" | "CNY" | "USD",
        lines: [{ product: { ...rfq.products, purchase_cost: Number(rfq.products.purchase_cost) }, qty: Math.max(Number(rfq.qty), Number(q.moq ?? 0)), price: Number(q.unit_price), supplierCode: "" }],
        notes: `As quoted for ${rfq.rfq_no}.`,
      };
      note = `${rfq.products.name}: from the quote awarded on ${rfq.rfq_no}.`;
    }
  }
  return (
    <>
      {note && <div className="mb-4"><Alert tone="blue">{note}{sp.packaging ? " The order line carries this design." : ""}</Alert></div>}
      <OrderBuilder {...options} preset={preset} kind={printer ? "packaging" : "import"} />
    </>
  );
}
