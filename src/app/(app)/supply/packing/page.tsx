import Link from "next/link";
import type { Metadata } from "next";
import { PackageCheck, Plus } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, inr, qty } from "@/lib/format";
import { PACKING_STATUS } from "@/lib/status";
import { Badge, Card, cn } from "@/components/ui";
import { LinkButton } from "@/components/chip";

export const metadata: Metadata = { title: "Packing" };

const VIEWS = [
  { key: "done", label: "Packed" },
  { key: "cancelled", label: "Cancelled" },
] as const;

export default async function PackingPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  await requireRole("super_admin", "manager", "warehouse");
  const { view: v } = await searchParams;
  const view = VIEWS.find((x) => x.key === v)?.key ?? "done";
  const supabase = await createClient();
  const { data: rows } = await supabase.from("packing_jobs")
    .select("id, job_no, packed_on, qty, unit_cost, labour_per_unit, status, products(name, sku), warehouses(name)")
    .eq("status", view).order("packed_on", { ascending: false }).order("created_at", { ascending: false }).limit(300);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {VIEWS.map((x) => (
            <Link key={x.key} href={x.key === "done" ? "/supply/packing" : `/supply/packing?view=${x.key}`}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium", view === x.key ? "border-primary bg-primary text-on-fill" : "border-slate-300 hover:border-slate-400")}>
              {x.label}
            </Link>
          ))}
        </div>
        <LinkButton href="/supply/packing/new" className="bg-primary text-on-fill hover:bg-primary-hover"><Plus className="size-4" /> Record packing</LinkButton>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Packing</th><th className="px-3 py-2.5">Product</th><th className="px-3 py-2.5 text-right">Units</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Labour / unit</th><th className="px-4 py-2.5 text-right">Cost / unit</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(rows ?? []).length === 0 && (
              <tr><td colSpan={5} className="px-4 py-12 text-center text-slate-500"><PackageCheck className="mx-auto mb-2 size-8 text-slate-300" />Nothing here.{view === "done" && <> <Link href="/supply/packing/new" className="font-medium text-fuchsia-700 underline">Record packing</Link> when units are boxed at the packing warehouse.</>}</td></tr>
            )}
            {(rows ?? []).map((j) => {
              const p = j.products as unknown as { name: string; sku: string } | null;
              const w = j.warehouses as unknown as { name: string } | null;
              return (
                <tr key={j.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><Link href={`/supply/packing/${j.id}`} className="font-mono text-xs font-medium hover:underline">{j.job_no}</Link><div className="text-xs text-slate-500">{date(j.packed_on)} · {w?.name}</div>{j.status !== "done" && <Badge tone={PACKING_STATUS[j.status].tone}>{PACKING_STATUS[j.status].label}</Badge>}</td>
                  <td className="px-3 py-2.5">{p?.name}<div className="font-mono text-xs text-slate-500">{p?.sku}</div></td>
                  <td className="tabular px-3 py-2.5 text-right">{qty(Number(j.qty))}</td>
                  <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{inr(Number(j.labour_per_unit))}</td>
                  <td className="tabular px-4 py-2.5 text-right font-semibold">{inr(Number(j.unit_cost))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
