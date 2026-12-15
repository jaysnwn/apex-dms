import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, dateTime, inr, qty } from "@/lib/format";
import { TRANSFER_STATUS } from "@/lib/status";
import { Alert, Badge, Card } from "@/components/ui";
import { CancelTransferButton, FreightButton, ReceiveTransferButton } from "../../costing-actions";

export const metadata: Metadata = { title: "Transfer" };

export default async function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  const { profile } = await requireRole("super_admin", "manager", "warehouse");
  const { id } = await params;
  const supabase = await createClient();
  const { data: t } = await supabase.from("stock_transfers")
    .select("*, from:warehouses!stock_transfers_tenant_id_from_warehouse_id_fkey(name), to:warehouses!stock_transfers_tenant_id_to_warehouse_id_fkey(name), suppliers(name)")
    .eq("id", id).maybeSingle();
  if (!t) notFound();
  const isOffice = profile.role !== "warehouse";
  const [{ data: lines }, { data: people }, { data: vendors }] = await Promise.all([
    supabase.from("stock_transfer_lines")
      .select("id, line_no, qty, cartons, received_qty, damaged_qty, products(name, sku), src:stock_batches!stock_transfer_lines_tenant_id_batch_id_fkey(batch_no, unit_cost), dest:stock_batches!stock_transfer_lines_tenant_id_dest_batch_id_fkey(batch_no, unit_cost)")
      .eq("transfer_id", id).order("line_no"),
    supabase.from("tenant_people").select("id, full_name"),
    isOffice ? supabase.from("suppliers").select("id, name").eq("is_active", true).order("name") : Promise.resolve({ data: [] as never[] }),
  ]);
  const uMap = new Map((people ?? []).map((u) => [u.id as string, u.full_name as string]));
  const st = TRANSFER_STATUS[t.status];
  type L = { id: string; line_no: number; qty: number; cartons: number; received_qty: number; damaged_qty: number; products: { name: string; sku: string }; src: { batch_no: string; unit_cost: number }; dest: { batch_no: string; unit_cost: number } | null };
  const rows = (lines ?? []) as unknown as L[];
  const cartons = rows.reduce((s, l) => s + Number(l.cartons), 0);
  const freight = Number(t.freight_inr);
  const perCarton = cartons > 0 ? freight / cartons : 0;

  return (
    <>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-mono text-lg font-semibold">{t.transfer_no}</h2>
            <Badge tone={st.tone}>{st.label}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-600">{(t.from as unknown as { name: string })?.name} → <span className="font-medium text-slate-900">{(t.to as unknown as { name: string })?.name}</span></p>
          <p className="text-sm text-slate-500">{[`sent ${date(t.sent_on)} by ${uMap.get(t.created_by ?? "") ?? "—"}`, t.received_on && `received ${date(t.received_on)}`, t.transporter, t.vehicle_no, t.lr_no && `LR ${t.lr_no}`].filter(Boolean).join(" · ")}</p>
          {t.status === "cancelled" && <p className="mt-1 text-sm text-slate-500">Cancelled {dateTime(t.cancelled_at)}: {t.cancel_reason}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {t.status === "in_transit" && <ReceiveTransferButton transferId={id} sentOn={t.sent_on} lines={rows.map((l) => ({ id: l.id, name: l.products.name, batchNo: l.src.batch_no, qty: Number(l.qty) }))} />}
          {isOffice && t.status !== "cancelled" && <FreightButton transferId={id} amount={freight} vendorId={t.freight_vendor_id} billNo={t.freight_bill_no} vendors={vendors ?? []} />}
          {t.status === "in_transit" && <CancelTransferButton transferId={id} />}
        </div>
      </div>
      {isOffice && t.status === "received" && freight === 0 && <div className="mb-6"><Alert tone="amber">Enter the freight bill: until then the received units carry no freight in their cost.</Alert></div>}

      <Card className="overflow-x-auto">
        <div className="border-b border-slate-100 px-4 py-3">
          <h3 className="font-semibold">Goods</h3>
          <p className="text-sm text-slate-500">{qty(cartons)} cartons{isOffice && freight > 0 ? ` · freight ${inr(freight)}, ${inr(perCarton)} a carton` : ""}. Each line&apos;s freight per unit = its cartons&apos; share ÷ its units.</p>
        </div>
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Product</th><th className="px-3 py-2.5 text-right">Sent</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Cartons</th><th className="px-3 py-2.5 text-right">Received</th><th className="px-3 py-2.5 text-right">Cost sent</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Freight / unit</th><th className="px-4 py-2.5 text-right">Cost here</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((l) => {
              const fr = cartons > 0 ? (freight * Number(l.cartons) / cartons) / Number(l.qty) : 0;
              const short = Number(l.qty) - Number(l.received_qty) - Number(l.damaged_qty);
              return (
                <tr key={l.id}>
                  <td className="px-4 py-2.5">{l.products.name}<div className="text-xs text-slate-500"><span className="font-mono">{l.src.batch_no}</span>{l.dest ? <> → <span className="font-mono">{l.dest.batch_no}</span></> : null}</div></td>
                  <td className="tabular px-3 py-2.5 text-right">{qty(Number(l.qty))}</td>
                  <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{qty(Number(l.cartons))}</td>
                  <td className="tabular px-3 py-2.5 text-right">{t.status === "received" ? <>{qty(Number(l.received_qty))}{(Number(l.damaged_qty) > 0 || short > 0) && <div className="text-xs text-slate-500">{[Number(l.damaged_qty) > 0 && `${qty(Number(l.damaged_qty))} damaged`, short > 0 && `${qty(short)} short`].filter(Boolean).join(" · ")}</div>}</> : "—"}</td>
                  <td className="tabular px-3 py-2.5 text-right">{inr(Number(l.src.unit_cost))}</td>
                  <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{freight > 0 ? inr(fr) : "—"}</td>
                  <td className="tabular px-4 py-2.5 text-right font-semibold">{l.dest ? inr(Number(l.dest.unit_cost)) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      {isOffice && freight > 0 && (
        <p className="mt-3 text-xs text-slate-500">Freight {inr(freight)}{t.suppliers ? ` · ${(t.suppliers as unknown as { name: string }).name}` : ""}{t.freight_bill_no ? ` · bill ${t.freight_bill_no}` : ""}</p>
      )}
    </>
  );
}
