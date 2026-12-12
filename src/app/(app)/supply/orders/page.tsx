import Link from "next/link";
import type { Metadata } from "next";
import { ClipboardList, Plus } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, inr } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { CURRENCY_SIGN, SUPPLY_ORDER_STATUS } from "@/lib/status";
import { Badge, Card, cn } from "@/components/ui";
import { LinkButton } from "@/components/chip";

export const metadata: Metadata = { title: "Purchase orders" };

const OPEN = ["draft", "pending_approval", "approved", "ordered", "in_production", "ready", "partly_received"];
const VIEWS = [
  { key: "open", label: "Open" },
  { key: "done", label: "Received and closed" },
  { key: "cancelled", label: "Cancelled" },
] as const;

export default async function SupplyOrdersPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager", "warehouse");
  const { view: v } = await searchParams;
  const view = VIEWS.find((x) => x.key === v)?.key ?? "open";
  const supabase = await createClient();
  let q = supabase
    .from("supply_orders")
    .select("id, po_no, status, order_date, expected_arrival, currency, total_fc, total_inr, suppliers(name), supply_order_lines(qty, received_qty)")
    .order("order_date", { ascending: false })
    .limit(300);
  q = view === "open" ? q.in("status", OPEN) : view === "done" ? q.in("status", ["received", "closed"]) : q.eq("status", "cancelled");
  const { data: rows } = await q;
  const today = todayIST();
  const isOffice = profile.role !== "warehouse";

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {VIEWS.map((x) => (
            <Link key={x.key} href={x.key === "open" ? "/supply/orders" : `/supply/orders?view=${x.key}`}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium", view === x.key ? "border-primary bg-primary text-on-fill" : "border-slate-300 hover:border-slate-400")}>
              {x.label}
            </Link>
          ))}
        </div>
        {isOffice && <LinkButton href="/supply/orders/new" className="bg-primary text-on-fill hover:bg-primary-hover"><Plus className="size-4" /> New order</LinkButton>}
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Order</th><th className="px-3 py-2.5">Supplier</th><th className="px-3 py-2.5">Status</th><th className="hidden px-3 py-2.5 md:table-cell">Expected</th><th className="px-3 py-2.5 text-right">Received</th><th className="px-4 py-2.5 text-right">Value</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(rows ?? []).length === 0 && (
              <tr><td colSpan={6} className="px-4 py-12 text-center text-slate-500"><ClipboardList className="mx-auto mb-2 size-8 text-slate-300" />No purchase orders here.{isOffice && view === "open" && <> <Link href="/supply/orders/new" className="font-medium text-fuchsia-700 underline">Create one</Link></>}</td></tr>
            )}
            {(rows ?? []).map((o) => {
              const st = SUPPLY_ORDER_STATUS[o.status];
              const ls = (o.supply_order_lines as unknown as { qty: number; received_qty: number }[]) ?? [];
              const ordered = ls.reduce((t, l) => t + Number(l.qty), 0);
              const got = ls.reduce((t, l) => t + Number(l.received_qty), 0);
              const late = o.expected_arrival && o.expected_arrival < today && OPEN.includes(o.status);
              return (
                <tr key={o.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><Link href={`/supply/orders/${o.id}`} className="font-mono text-xs font-medium hover:underline">{o.po_no}</Link><div className="text-xs text-slate-500">{date(o.order_date)}</div></td>
                  <td className="px-3 py-2.5 font-medium">{(o.suppliers as unknown as { name: string }).name}</td>
                  <td className="px-3 py-2.5"><Badge tone={st.tone}>{st.label}</Badge></td>
                  <td className="hidden px-3 py-2.5 md:table-cell">{o.expected_arrival ? <Badge tone={late ? "red" : "blue"}>{late ? "Late · " : ""}{date(o.expected_arrival)}</Badge> : <span className="text-slate-400">—</span>}</td>
                  <td className="tabular px-3 py-2.5 text-right">{got.toLocaleString("en-IN")} / {ordered.toLocaleString("en-IN")}</td>
                  <td className="tabular px-4 py-2.5 text-right"><span className="font-semibold">{inr(o.total_inr, { decimals: false })}</span>{o.currency !== "INR" && <div className="text-xs text-slate-500">{CURRENCY_SIGN[o.currency]}{Number(o.total_fc).toLocaleString("en-IN")}</div>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
