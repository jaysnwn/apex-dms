import Link from "next/link";
import type { Metadata } from "next";
import { ClipboardCheck } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, inr, qty } from "@/lib/format";
import { Badge, Card } from "@/components/ui";
import { QcButton } from "../qc-button";
import { qcTargets } from "../data";

export const metadata: Metadata = { title: "Receiving & QC" };

export default async function ReceivingPage() {
  await requireRole("super_admin", "manager", "warehouse");
  const supabase = await createClient();
  const [{ data: pending }, { data: recent }, targets] = await Promise.all([
    supabase.from("goods_receipt_lines")
      .select("id, received_qty, damaged_qty, products(name, sku, unit_code), stock_batches(batch_no, unit_cost), goods_receipts(id, grn_no, received_on, warehouses(name, site), supply_orders(id, po_no, suppliers(name)))")
      .eq("qc_status", "pending").order("id").limit(300),
    supabase.from("goods_receipt_lines")
      .select("id, accepted_qty, rejected_qty, qc_at, qc_note, products(name), stock_batches(batch_no), goods_receipts(grn_no)")
      .eq("qc_status", "done").order("qc_at", { ascending: false }).limit(20),
    qcTargets(),
  ]);

  return (
    <>
      <p className="mb-4 text-sm text-slate-500">Goods wait in QC hold until checked. Record how many passed and how many were rejected: passed units move to the warehouse you choose and become usable; rejected units go to Rejected and can never be sold.</p>
      <Card className="mb-6 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Product</th><th className="px-3 py-2.5">Batch</th><th className="px-3 py-2.5">Receipt</th><th className="px-3 py-2.5 text-right">To check</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Cost / unit</th><th className="px-4 py-2.5"></th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(pending ?? []).length === 0 && (
              <tr><td colSpan={6} className="px-4 py-12 text-center text-slate-500"><ClipboardCheck className="mx-auto mb-2 size-8 text-slate-300" />Nothing waiting for QC.</td></tr>
            )}
            {(pending ?? []).map((l) => {
              const p = l.products as unknown as { name: string; sku: string; unit_code: string };
              const b = l.stock_batches as unknown as { batch_no: string; unit_cost: number } | null;
              const r = l.goods_receipts as unknown as { id: string; grn_no: string; received_on: string; warehouses: { name: string; site: string | null }; supply_orders: { id: string; po_no: string; suppliers: { name: string } } };
              const toCheck = Number(l.received_qty) - Number(l.damaged_qty);
              return (
                <tr key={l.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><div className="font-medium">{p.name}</div><div className="font-mono text-xs text-slate-500">{p.sku}</div></td>
                  <td className="px-3 py-2.5 font-mono text-xs">{b?.batch_no ?? "—"}</td>
                  <td className="px-3 py-2.5"><span className="font-mono text-xs">{r.grn_no}</span><div className="text-xs text-slate-500">{date(r.received_on)} · <Link href={`/supply/orders/${r.supply_orders.id}`} className="hover:underline">{r.supply_orders.po_no}</Link> · {r.supply_orders.suppliers.name}</div></td>
                  <td className="tabular px-3 py-2.5 text-right">{qty(toCheck)} {p.unit_code}<div className="text-xs text-slate-500">in {r.warehouses.name}</div></td>
                  <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{b ? inr(b.unit_cost) : "—"}</td>
                  <td className="px-4 py-2.5 text-right"><QcButton lineId={l.id} productName={p.name} toCheck={toCheck} site={r.warehouses.site} targets={targets} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      {(recent ?? []).length > 0 && (
        <Card className="p-5">
          <h3 className="mb-2 font-semibold">QC recorded lately</h3>
          <ul className="divide-y divide-slate-100 text-sm">
            {(recent ?? []).map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><span className="font-medium">{(l.products as unknown as { name: string }).name}</span><span className="block text-xs text-slate-500"><span className="font-mono">{(l.stock_batches as unknown as { batch_no: string } | null)?.batch_no}</span> · {(l.goods_receipts as unknown as { grn_no: string }).grn_no}{l.qc_note ? ` · ${l.qc_note}` : ""}</span></span>
                <span className="flex gap-2"><Badge tone="green">{qty(l.accepted_qty)} passed</Badge>{Number(l.rejected_qty) > 0 && <Badge tone="red">{qty(l.rejected_qty)} rejected</Badge>}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
