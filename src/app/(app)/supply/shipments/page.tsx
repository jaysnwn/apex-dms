import Link from "next/link";
import type { Metadata } from "next";
import { Plus, Ship } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, inr } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { SHIPMENT_MODE, SHIPMENT_STATUS } from "@/lib/status";
import { Badge, Card, cn } from "@/components/ui";
import { LinkButton } from "@/components/chip";

export const metadata: Metadata = { title: "Shipments" };

const OPEN = ["planned", "in_transit", "at_port", "cleared"];
const VIEWS = [
  { key: "open", label: "On the way" },
  { key: "costs", label: "Delivered · costs open" },
  { key: "done", label: "Costs final" },
  { key: "cancelled", label: "Cancelled" },
] as const;

export default async function ShipmentsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager", "warehouse");
  const { view: v } = await searchParams;
  const view = VIEWS.find((x) => x.key === v)?.key ?? "open";
  const supabase = await createClient();
  let q = supabase
    .from("shipments")
    .select("id, shipment_no, mode, status, bl_no, container_no, origin_port, destination_port, eta, delivered_on, costs_final, created_at, suppliers(name), shipment_lines(qty), shipment_costs(amount_inr, basis)")
    .order("created_at", { ascending: false })
    .limit(300);
  q = view === "open" ? q.in("status", OPEN)
    : view === "costs" ? q.eq("status", "delivered").eq("costs_final", false)
    : view === "done" ? q.eq("costs_final", true)
    : q.eq("status", "cancelled");
  const { data: rows } = await q;
  const today = todayIST();
  const isOffice = profile.role !== "warehouse";

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {VIEWS.map((x) => (
            <Link key={x.key} href={x.key === "open" ? "/supply/shipments" : `/supply/shipments?view=${x.key}`}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium", view === x.key ? "border-primary bg-primary text-on-fill" : "border-slate-300 hover:border-slate-400")}>
              {x.label}
            </Link>
          ))}
        </div>
        {isOffice && <LinkButton href="/supply/shipments/new" className="bg-primary text-on-fill hover:bg-primary-hover"><Plus className="size-4" /> New shipment</LinkButton>}
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Shipment</th><th className="px-3 py-2.5">Route</th><th className="px-3 py-2.5">Status</th><th className="hidden px-3 py-2.5 md:table-cell">Arrival</th><th className="px-3 py-2.5 text-right">Units</th><th className="px-4 py-2.5 text-right">Costs</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(rows ?? []).length === 0 && (
              <tr><td colSpan={6} className="px-4 py-12 text-center text-slate-500"><Ship className="mx-auto mb-2 size-8 text-slate-300" />No shipments here.{isOffice && view === "open" && <> <Link href="/supply/shipments/new" className="font-medium text-fuchsia-700 underline">Create one</Link> when goods leave the supplier.</>}</td></tr>
            )}
            {(rows ?? []).map((s) => {
              const st = SHIPMENT_STATUS[s.status];
              const units = ((s.shipment_lines as unknown as { qty: number }[]) ?? []).reduce((t, l) => t + Number(l.qty), 0);
              const costs = ((s.shipment_costs as unknown as { amount_inr: number; basis: string | null }[]) ?? []).filter((c) => c.basis).reduce((t, c) => t + Number(c.amount_inr), 0);
              const late = s.eta && s.eta < today && OPEN.includes(s.status);
              const fw = s.suppliers as unknown as { name: string } | null;
              return (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><Link href={`/supply/shipments/${s.id}`} className="font-mono text-xs font-medium hover:underline">{s.shipment_no}</Link><div className="text-xs text-slate-500">{SHIPMENT_MODE[s.mode]}{s.container_no ? ` · ${s.container_no}` : s.bl_no ? ` · ${s.bl_no}` : ""}</div></td>
                  <td className="px-3 py-2.5">{[s.origin_port, s.destination_port].filter(Boolean).join(" → ") || <span className="text-slate-400">—</span>}{fw && <div className="text-xs text-slate-500">{fw.name}</div>}</td>
                  <td className="px-3 py-2.5"><Badge tone={st.tone}>{st.label}</Badge>{s.costs_final && <div className="mt-1"><Badge tone="green">Costs final</Badge></div>}</td>
                  <td className="hidden px-3 py-2.5 md:table-cell">{s.delivered_on ? date(s.delivered_on) : s.eta ? <Badge tone={late ? "red" : "blue"}>{late ? "Late · " : ""}{date(s.eta)}</Badge> : <span className="text-slate-400">—</span>}</td>
                  <td className="tabular px-3 py-2.5 text-right">{units.toLocaleString("en-IN")}</td>
                  <td className="tabular px-4 py-2.5 text-right font-semibold">{costs ? inr(costs, { decimals: false }) : <span className="font-normal text-slate-400">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
