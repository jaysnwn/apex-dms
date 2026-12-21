import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Truck } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, dateTime, inr, qty } from "@/lib/format";
import { PACKING_STATUS } from "@/lib/status";
import { Badge, Card } from "@/components/ui";
import { LinkButton } from "@/components/chip";
import { CancelPackingButton } from "@/app/(app)/supply/costing-actions";
import { PART_LABELS } from "@/app/(app)/supply/costing-data";

export const metadata: Metadata = { title: "Packing" };

export default async function PackingJobPage({ params }: { params: Promise<{ id: string }> }) {
  const { profile } = await requireRole("super_admin");
  const { id } = await params;
  const supabase = await createClient();
  const { data: j } = await supabase.from("packing_jobs").select("*, products(id, name, sku), warehouses(name), stock_batches(batch_no)").eq("id", id).maybeSingle();
  if (!j) notFound();
  const [{ data: lines }, { data: people }, { data: left }] = await Promise.all([
    supabase.from("packing_job_lines").select("id, component_id, role, qty, unit_cost, products(name, sku), stock_batches(batch_no)").eq("job_id", id),
    supabase.from("tenant_people").select("id, full_name"),
    j.batch_id ? supabase.from("batch_stock").select("qty").eq("batch_id", j.batch_id).eq("warehouse_id", j.warehouse_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const uMap = new Map((people ?? []).map((u) => [u.id as string, u.full_name as string]));
  const p = j.products as unknown as { id: string; name: string; sku: string };
  const st = PACKING_STATUS[j.status];
  const parts = (j.cost_parts ?? {}) as Record<string, number>;
  const stillHere = Number(left?.qty ?? 0);
  const byLine = [...(lines ?? [])].sort((a, b) => a.role.localeCompare(b.role));

  return (
    <>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-mono text-lg font-semibold">{j.job_no}</h2>
            <Badge tone={st.tone}>{st.label}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-600">{qty(Number(j.qty))} × {profile.role === "warehouse" ? p.name : <Link href={`/supply/costing/${p.id}`} className="font-medium text-slate-900 hover:underline">{p.name}</Link>} <span className="font-mono text-xs text-slate-500">{p.sku}</span></p>
          <p className="text-sm text-slate-500">Packed {date(j.packed_on)} at {(j.warehouses as unknown as { name: string })?.name} · by {uMap.get(j.created_by ?? "") ?? "—"}</p>
          {j.status === "cancelled" && <p className="mt-1 text-sm text-slate-500">Cancelled {dateTime(j.cancelled_at)}: {j.cancel_reason}</p>}
        </div>
        {j.status === "done" && (
          <div className="flex flex-wrap gap-2">
            {stillHere > 0 && <LinkButton href="/supply/transfers/new" className="bg-primary text-on-fill hover:bg-primary-hover"><Truck className="size-4" /> Send to warehouse</LinkButton>}
            {stillHere === Number(j.qty) && <CancelPackingButton jobId={id} />}
          </div>
        )}
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <Card className="overflow-x-auto">
          <div className="border-b border-slate-100 px-4 py-3">
            <h3 className="font-semibold">Used</h3>
            <p className="text-sm text-slate-500">Taken from the packing warehouse, oldest batch first, at what each cost.</p>
          </div>
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
              <tr><th className="px-4 py-2.5">Item</th><th className="px-3 py-2.5 text-right">Used</th><th className="px-3 py-2.5 text-right">Cost each</th><th className="px-4 py-2.5 text-right">Value</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {byLine.map((l) => {
                const c = l.products as unknown as { name: string; sku: string };
                const b = l.stock_batches as unknown as { batch_no: string } | null;
                return (
                  <tr key={l.id}>
                    <td className="px-4 py-2.5">{c.name}<div className="text-xs text-slate-500">{l.role === "packaging" ? "Packaging" : "Part"} · <span className="font-mono">{b?.batch_no ?? "no batch"}</span></div></td>
                    <td className="tabular px-3 py-2.5 text-right">{qty(Number(l.qty))}</td>
                    <td className="tabular px-3 py-2.5 text-right">{inr(Number(l.unit_cost))}</td>
                    <td className="tabular px-4 py-2.5 text-right">{inr(Number(l.qty) * Number(l.unit_cost))}</td>
                  </tr>
                );
              })}
              <tr><td className="px-4 py-2.5">Labour</td><td className="tabular px-3 py-2.5 text-right">{qty(Number(j.qty))}</td><td className="tabular px-3 py-2.5 text-right">{inr(Number(j.labour_per_unit))}</td><td className="tabular px-4 py-2.5 text-right">{inr(Number(j.qty) * Number(j.labour_per_unit))}</td></tr>
            </tbody>
          </table>
        </Card>
        <Card className="p-5">
          <h3 className="mb-3 font-semibold">Cost per packed unit</h3>
          <dl className="tabular space-y-1.5 text-sm">
            {PART_LABELS.filter(([k]) => k !== "freight").map(([k, label]) => (
              <div key={k} className="flex justify-between gap-3"><dt className="text-slate-500">{label}</dt><dd className="font-medium">{inr(Number(parts[k] ?? 0))}</dd></div>
            ))}
            <div className="flex justify-between gap-3 border-t border-slate-100 pt-1.5 font-semibold"><dt>Cost</dt><dd>{inr(Number(j.unit_cost))}</dd></div>
          </dl>
          <p className="mt-3 text-xs text-slate-500">Batch <span className="font-mono">{(j.stock_batches as unknown as { batch_no: string } | null)?.batch_no}</span>; {qty(stillHere)} still at the packing warehouse. Freight is added when it is received at the selling warehouse.</p>
        </Card>
      </div>
    </>
  );
}
