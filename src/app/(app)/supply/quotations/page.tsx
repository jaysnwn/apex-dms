import Link from "next/link";
import type { Metadata } from "next";
import { FileQuestion, Plus } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, qty } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { RFQ_STATUS } from "@/lib/status";
import { Badge, Card, cn } from "@/components/ui";
import { LinkButton } from "@/components/chip";

export const metadata: Metadata = { title: "Quotations" };

const VIEWS = [
  { key: "open", label: "Waiting for quotes" },
  { key: "awarded", label: "Awarded" },
  { key: "cancelled", label: "Cancelled" },
] as const;

export default async function QuotationsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  await requireRole("super_admin", "manager");
  const { view: v } = await searchParams;
  const view = VIEWS.find((x) => x.key === v)?.key ?? "open";
  const supabase = await createClient();
  const { data: rows } = await supabase.from("rfqs")
    .select("id, rfq_no, qty, needed_by, status, created_at, products(name, sku), rfq_quotes!rfq_quotes_tenant_id_rfq_id_fkey(id), awarded:rfq_quotes!rfqs_awarded_quote_fkey(suppliers(name))")
    .eq("status", view).order("created_at", { ascending: false }).limit(300);
  const today = todayIST();

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {VIEWS.map((x) => (
            <Link key={x.key} href={x.key === "open" ? "/supply/quotations" : `/supply/quotations?view=${x.key}`}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium", view === x.key ? "border-primary bg-primary text-on-fill" : "border-slate-300 hover:border-slate-400")}>
              {x.label}
            </Link>
          ))}
        </div>
        <LinkButton href="/supply/quotations/new" className="bg-primary text-on-fill hover:bg-primary-hover"><Plus className="size-4" /> Ask for quotes</LinkButton>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Request</th><th className="px-3 py-2.5">Product</th><th className="px-3 py-2.5 text-right">Quantity</th><th className="px-4 py-2.5 text-right">Quotes</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(rows ?? []).length === 0 && (
              <tr><td colSpan={4} className="px-4 py-12 text-center text-slate-500"><FileQuestion className="mx-auto mb-2 size-8 text-slate-300" />No requests here.{view === "open" && <> <Link href="/supply/quotations/new" className="font-medium text-fuchsia-700 underline">Ask for quotes</Link> to compare suppliers before ordering.</>}</td></tr>
            )}
            {(rows ?? []).map((r) => {
              const p = r.products as unknown as { name: string; sku: string };
              const n = ((r.rfq_quotes as unknown as { id: string }[]) ?? []).length;
              const winner = (r.awarded as unknown as { suppliers: { name: string } } | null)?.suppliers?.name;
              const late = r.status === "open" && r.needed_by && r.needed_by < today;
              return (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><Link href={`/supply/quotations/${r.id}`} className="font-mono text-xs font-medium hover:underline">{r.rfq_no}</Link><div className="text-xs text-slate-500">{date(r.created_at)}{r.needed_by ? ` · needed by ${date(r.needed_by)}` : ""}</div>{late && <Badge tone="red">Past the date</Badge>}</td>
                  <td className="px-3 py-2.5"><div className="font-medium">{p.name}</div><div className="font-mono text-xs text-slate-500">{p.sku}</div></td>
                  <td className="tabular px-3 py-2.5 text-right">{qty(Number(r.qty))}</td>
                  <td className="px-4 py-2.5 text-right">{winner ? <Badge tone={RFQ_STATUS.awarded.tone}>{winner}</Badge> : <span className="tabular">{n}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
