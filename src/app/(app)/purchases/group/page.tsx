import Link from "next/link";
import type { Metadata } from "next";
import { Building2 } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, inr, qty } from "@/lib/format";
import { Badge, Card } from "@/components/ui";
import { builderOptions } from "../data";
import { GroupPurchaseButton } from "./group-purchase-button";

export const metadata: Metadata = { title: "From our businesses" };

type Line = { line_no: number; sku: string; name: string; qty: number; gst_rate: number };

export default async function GroupInvoicesPage() {
  await requireRole("super_admin", "manager", "billing");
  const supabase = await createClient();
  const [{ data: invoices, error }, options, { data: products }] = await Promise.all([
    supabase.rpc("group_invoices"),
    builderOptions(),
    supabase.from("products").select("id, sku, name, brand_id, gst_rate").eq("is_active", true).is("item_type", null).limit(10000),
  ]);
  const bySku = new Map((products ?? []).map((p) => [String(p.sku).trim().toUpperCase(), p]));
  const rows = invoices ?? [];

  return (
    <>
      <p className="mb-4 text-sm text-slate-500">
        Invoices our other businesses on this system made out to our GSTIN. Make one a purchase order here; receive it when the goods arrive, as with any purchase.
      </p>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Invoice</th><th className="px-3 py-2.5">From</th><th className="px-3 py-2.5 text-right">Units</th><th className="px-3 py-2.5 text-right">Value</th><th className="px-4 py-2.5"></th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(error || rows.length === 0) && (
              <tr><td colSpan={5} className="px-4 py-12 text-center text-slate-500"><Building2 className="mx-auto mb-2 size-8 text-slate-300" />{error ? "Could not load the invoices. Try again." : "No invoices from our other businesses."}</td></tr>
            )}
            {rows.map((g) => {
              const lines = (g.lines as unknown as Line[]) ?? [];
              const missing = lines.filter((l) => !bySku.has(String(l.sku).trim().toUpperCase()));
              const gstOff = lines.filter((l) => { const p = bySku.get(String(l.sku).trim().toUpperCase()); return p && Number(p.gst_rate) !== Number(l.gst_rate); });
              const brandId = lines.map((l) => bySku.get(String(l.sku).trim().toUpperCase())?.brand_id).find(Boolean) ?? null;
              const warehouses = options.warehouses.filter((w) => !w.brand_id || !brandId || w.brand_id === brandId);
              const done = g.purchase_id && g.purchase_status !== "cancelled";
              const units = lines.reduce((t, l) => t + Number(l.qty), 0);
              return (
                <tr key={g.invoice_id} className="align-top hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <span className="font-mono text-xs font-medium">{g.invoice_no}</span>
                    <div className="text-xs text-slate-500">{date(g.invoice_date)}</div>
                    {g.status === "cancelled" && <Badge tone="red">Cancelled by the seller</Badge>}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-medium">{g.seller_name}</div>
                    <div className="font-mono text-xs text-slate-500">{g.seller_gstin}</div>
                    {!done && g.status === "issued" && missing.length > 0 && (
                      <div className="mt-1 text-xs text-red-700">Add first, with the same SKU: {missing.map((l) => `${l.name} (${l.sku})`).join(", ")}</div>
                    )}
                    {!done && g.status === "issued" && gstOff.length > 0 && (
                      <div className="mt-1 text-xs text-red-700">GST rate differs here: {gstOff.map((l) => l.name).join(", ")}</div>
                    )}
                  </td>
                  <td className="tabular px-3 py-2.5 text-right">{qty(units)}<div className="text-xs text-slate-500">{lines.length} product{lines.length === 1 ? "" : "s"}</div></td>
                  <td className="tabular px-3 py-2.5 text-right font-semibold">{inr(g.grand_total)}</td>
                  <td className="px-4 py-2.5 text-right">
                    {done ? (
                      <div className="flex flex-col items-end gap-1">
                        <Link href={`/purchases/${g.purchase_id}`} className="font-mono text-xs font-medium text-fuchsia-700 hover:underline">{g.purchase_no}</Link>
                        {g.status === "cancelled" && g.purchase_status === "ordered" && <span className="text-xs text-red-700">Cancel this purchase order</span>}
                        {g.status === "cancelled" && g.purchase_status === "received" && <span className="text-xs text-red-700">Received: return or cancel it</span>}
                      </div>
                    ) : g.status === "issued" ? (
                      <GroupPurchaseButton
                        invoiceId={g.invoice_id} invoiceNo={g.invoice_no} sellerName={g.seller_name} total={Number(g.grand_total)}
                        suppliers={options.suppliers.map((s) => ({ id: s.id, name: s.name, gstin: s.gstin }))} supplierId={g.supplier_id}
                        warehouses={warehouses.map((w) => ({ id: w.id, name: w.name }))}
                        blocked={missing.length > 0 || gstOff.length > 0}
                      />
                    ) : <span className="text-xs text-slate-400">—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
