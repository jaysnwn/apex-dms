import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { InvoiceEditor, type EditorLine } from "./invoice-editor";

export const metadata: Metadata = { title: "Edit invoice" };

export default async function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole("super_admin", "manager");
  const { id } = await params;
  const supabase = await createClient();
  const { data: inv } = await supabase.from("invoices").select("id, invoice_no, brand_id, retailer_id, status, is_opening, is_igst, grand_total, retailer_snapshot").eq("id", id).maybeSingle();
  if (!inv) notFound();
  if (inv.status !== "issued" || inv.is_opening) redirect(`/sales/invoices/${id}`);

  const [{ data: lines }, { data: dispatch }, { data: cns }, { data: bal }, { data: brand }] = await Promise.all([
    supabase.from("invoice_lines").select("id, line_no, product_id, product_name, sku, unit_code, qty, unit_price, price_mode, discount_pct, discount_amount, taxable_value, gst_rate, cgst, sgst, igst, line_total").eq("invoice_id", id).order("line_no"),
    supabase.from("dispatches").select("status, warehouses(name)").eq("invoice_id", id).maybeSingle(),
    supabase.from("credit_notes").select("id").eq("invoice_id", id).eq("status", "issued"),
    supabase.from("invoice_balances").select("paid, credited, balance").eq("invoice_id", id).maybeSingle(),
    supabase.from("brands").select("name").eq("id", inv.brand_id as string).maybeSingle(),
  ]);
  const productIds = [...new Set((lines ?? []).map((l) => l.product_id as string))];
  const [{ data: cnl }, { data: stock }] = await Promise.all([
    (cns ?? []).length
      ? supabase.from("credit_note_lines").select("invoice_line_id, qty").in("credit_note_id", (cns ?? []).map((c) => c.id))
      : Promise.resolve({ data: [] as { invoice_line_id: string; qty: number }[] }),
    productIds.length ? supabase.from("product_stock").select("product_id, available").in("product_id", productIds) : Promise.resolve({ data: [] }),
  ]);
  const returned = new Map<string, number>();
  for (const c of cnl ?? []) returned.set(c.invoice_line_id, (returned.get(c.invoice_line_id) ?? 0) + Number(c.qty));
  const stockMap = new Map((stock ?? []).map((s) => [s.product_id as string, Number(s.available)]));
  // What this invoice already holds of each product counts as available for it.
  const ownQty = new Map<string, number>();
  for (const l of lines ?? []) ownQty.set(l.product_id, (ownQty.get(l.product_id) ?? 0) + Number(l.qty));

  const dispatched = dispatch?.status === "dispatched" || dispatch?.status === "delivered";
  const brandName = brand?.name ?? "";
  const editorLines: EditorLine[] = (lines ?? []).map((l) => ({
    lineId: l.id,
    product: {
      id: l.product_id, name: l.product_name, sku: l.sku, brand_id: inv.brand_id as string, brand_name: brandName,
      unit_code: l.unit_code, retailer_price: Number(l.unit_price), retailer_price_mode: l.price_mode as "inclusive" | "exclusive",
      mrp: 0, gst_rate: Number(l.gst_rate),
      available: (stockMap.get(l.product_id) ?? 0) + (ownQty.get(l.product_id) ?? 0),
    },
    qty: Number(l.qty),
    discount: Number(l.discount_pct),
    price: null,
    returned: returned.get(l.id) ?? 0,
    original: {
      qty: Number(l.qty), price: Number(l.unit_price), discount: Number(l.discount_pct),
      gross: Number(l.taxable_value) + Number(l.discount_amount), discountAmount: Number(l.discount_amount),
      taxable: Number(l.taxable_value), tax: Number(l.cgst) + Number(l.sgst) + Number(l.igst), total: Number(l.line_total),
    },
  }));

  return (
    <>
      <p className="mb-4 text-sm text-slate-500">
        Editing invoice <span className="font-mono font-medium text-slate-800">{inv.invoice_no}</span> · {(inv.retailer_snapshot as { shop_name?: string }).shop_name}
      </p>
      <InvoiceEditor
        invoiceId={id}
        brandId={inv.brand_id as string}
        brandName={brandName}
        oldTotal={Number(inv.grand_total)}
        paid={Number(bal?.paid ?? 0)}
        dispatched={dispatched}
        warehouseName={(dispatch?.warehouses as unknown as { name: string } | null)?.name ?? null}
        initialLines={editorLines}
        ownQty={Object.fromEntries(ownQty)}
      />
    </>
  );
}
