import Link from "next/link";
import type { Metadata } from "next";
import { Plus, Truck } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, inr, qty } from "@/lib/format";
import { todayIST, addDays } from "@/lib/gst";
import { TRANSFER_STATUS } from "@/lib/status";
import { Badge, Card, cn } from "@/components/ui";
import { LinkButton } from "@/components/chip";

export const metadata: Metadata = { title: "Transfers" };

const VIEWS = [
  { key: "in_transit", label: "On the way" },
  { key: "received", label: "Received" },
  { key: "no_freight", label: "Freight missing" },
  { key: "cancelled", label: "Cancelled" },
] as const;

export default async function TransfersPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager", "warehouse");
  const { view: v } = await searchParams;
  const view = VIEWS.find((x) => x.key === v)?.key ?? "in_transit";
  const supabase = await createClient();
  const { data: rows } = await supabase.from("stock_transfers")
    .select("id, transfer_no, status, sent_on, received_on, freight_inr, transporter, lr_no, from:warehouses!stock_transfers_tenant_id_from_warehouse_id_fkey(name), to:warehouses!stock_transfers_tenant_id_to_warehouse_id_fkey(name), stock_transfer_lines(qty, cartons)")
    .eq("status", view === "no_freight" ? "received" : view).filter("freight_inr", view === "no_freight" ? "eq" : "gte", 0).order("sent_on", { ascending: false }).order("created_at", { ascending: false }).limit(300);
  const old = addDays(todayIST(), -5);
  const isOffice = profile.role !== "warehouse";

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {VIEWS.map((x) => (
            <Link key={x.key} href={x.key === "in_transit" ? "/supply/transfers" : `/supply/transfers?view=${x.key}`}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium", view === x.key ? "border-primary bg-primary text-on-fill" : "border-slate-300 hover:border-slate-400")}>
              {x.label}
            </Link>
          ))}
        </div>
        <LinkButton href="/supply/transfers/new" className="bg-primary text-on-fill hover:bg-primary-hover"><Plus className="size-4" /> Send stock</LinkButton>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Transfer</th><th className="px-3 py-2.5">Route</th><th className="px-3 py-2.5 text-right">Units</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Cartons</th>{isOffice && <th className="px-4 py-2.5 text-right">Freight</th>}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(rows ?? []).length === 0 && (
              <tr><td colSpan={5} className="px-4 py-12 text-center text-slate-500"><Truck className="mx-auto mb-2 size-8 text-slate-300" />{view === "no_freight" ? "Every received transfer has its freight." : "No transfers here."}{view === "in_transit" && <> <Link href="/supply/transfers/new" className="font-medium text-fuchsia-700 underline">Send stock</Link> from the packing warehouse to the selling warehouse.</>}</td></tr>
            )}
            {(rows ?? []).map((t) => {
              const ls = (t.stock_transfer_lines as unknown as { qty: number; cartons: number }[]) ?? [];
              const late = t.status === "in_transit" && t.sent_on < old;
              return (
                <tr key={t.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><Link href={`/supply/transfers/${t.id}`} className="font-mono text-xs font-medium hover:underline">{t.transfer_no}</Link><div className="text-xs text-slate-500">sent {date(t.sent_on)}{t.received_on ? ` · received ${date(t.received_on)}` : ""}</div>{late && <Badge tone="red">On the road 5+ days</Badge>}{t.status !== "in_transit" && view !== t.status && view !== "no_freight" && <Badge tone={TRANSFER_STATUS[t.status].tone}>{TRANSFER_STATUS[t.status].label}</Badge>}</td>
                  <td className="px-3 py-2.5">{(t.from as unknown as { name: string })?.name} → {(t.to as unknown as { name: string })?.name}{(t.transporter || t.lr_no) && <div className="text-xs text-slate-500">{[t.transporter, t.lr_no && `LR ${t.lr_no}`].filter(Boolean).join(" · ")}</div>}</td>
                  <td className="tabular px-3 py-2.5 text-right">{qty(ls.reduce((s, l) => s + Number(l.qty), 0))}</td>
                  <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{qty(ls.reduce((s, l) => s + Number(l.cartons), 0))}</td>
                  {isOffice && <td className="tabular px-4 py-2.5 text-right">{Number(t.freight_inr) > 0 ? inr(Number(t.freight_inr)) : <span className="text-amber-700">not entered</span>}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
