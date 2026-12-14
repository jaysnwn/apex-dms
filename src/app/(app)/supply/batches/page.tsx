import Link from "next/link";
import type { Metadata } from "next";
import { Layers } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, inr, qty } from "@/lib/format";
import { ITEM_TYPE, WAREHOUSE_PURPOSE } from "@/lib/status";
import { Badge, Card } from "@/components/ui";

export const metadata: Metadata = { title: "Batches" };

export default async function BatchesPage() {
  await requireRole("super_admin", "manager", "warehouse");
  const supabase = await createClient();
  const { data: rows } = await supabase.from("batch_stock")
    .select("batch_id, batch_no, product_name, sku, item_type, unit_cost, cost_status, received_on, warehouse_name, purpose, site, qty, goods_cost, landed_cost, shipment_id, shipment_no")
    .neq("qty", 0).order("received_on", { ascending: false }).order("batch_no").limit(500);
  const value = (rows ?? []).filter((r) => r.purpose !== "rejected").reduce((t, r) => t + Number(r.qty) * Number(r.unit_cost), 0);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">Every batch with its cost and where its units are now. Cost is without recoverable GST. Goods received against a shipment carry its freight, duty and other costs; the cost becomes actual when the shipment&apos;s costs are marked final.</p>
        <p className="text-sm">Stock value (not rejected) <span className="tabular font-semibold">{inr(value)}</span></p>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Batch</th><th className="px-3 py-2.5">Product</th><th className="px-3 py-2.5">Where</th><th className="px-3 py-2.5 text-right">Units</th><th className="px-3 py-2.5 text-right">Cost / unit</th><th className="px-4 py-2.5 text-right">Value</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(rows ?? []).length === 0 && (
              <tr><td colSpan={6} className="px-4 py-12 text-center text-slate-500"><Layers className="mx-auto mb-2 size-8 text-slate-300" />No batches yet. Batches are made when goods are received against a purchase order.</td></tr>
            )}
            {(rows ?? []).map((r) => (
              <tr key={`${r.batch_id}-${r.warehouse_name}`} className="hover:bg-slate-50">
                <td className="px-4 py-2.5"><span className="font-mono text-xs font-medium">{r.batch_no}</span><div className="text-xs text-slate-500">{date(r.received_on)}{r.shipment_id && <> · <Link href={`/supply/shipments/${r.shipment_id}`} className="font-mono hover:underline">{r.shipment_no}</Link></>}</div></td>
                <td className="px-3 py-2.5"><div className="font-medium">{r.product_name}</div><div className="text-xs text-slate-500"><span className="font-mono">{r.sku}</span> · {ITEM_TYPE[r.item_type ?? "finished"]}</div></td>
                <td className="px-3 py-2.5">{r.warehouse_name}{r.site ? <span className="text-slate-500"> · {r.site}</span> : null}{r.purpose && <div><Badge tone={r.purpose === "rejected" ? "red" : r.purpose === "qc_hold" ? "amber" : "blue"}>{WAREHOUSE_PURPOSE[r.purpose]}</Badge></div>}</td>
                <td className="tabular px-3 py-2.5 text-right">{qty(r.qty)}</td>
                <td className="tabular px-3 py-2.5 text-right">{inr(r.unit_cost)}<div className="text-xs text-slate-400">{r.landed_cost != null && r.goods_cost != null ? `${inr(r.goods_cost)} goods + ${inr(r.landed_cost)} costs · ` : ""}{r.cost_status === "actual" ? "actual" : "estimated"}</div></td>
                <td className="tabular px-4 py-2.5 text-right font-semibold">{inr(Number(r.qty) * Number(r.unit_cost))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
