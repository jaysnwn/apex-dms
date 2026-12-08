import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AlertTriangle, FileDown } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { Tabs } from "@/components/tabs";
import { build, loadGstMonth, monthLabel, parseMonth } from "@/lib/gst-returns";
import { GST_TABS } from "../tabs";
import { MonthForm } from "../month-form";

export const metadata: Metadata = { title: "GST filing" };

const fileLink = "inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-surface px-4 text-sm font-medium hover:bg-slate-50";

// GST filing for the CA: one month of CONQRETE's GST documents (BLUEI is non-GST),
// the month box, the two downloads and the tabs. Each tab is one list.
export default async function GstMonthLayout({ children, params }: { children: React.ReactNode; params: Promise<{ month: string }> }) {
  await requireRole("ca", "super_admin", "manager");
  const { month: raw } = await params;
  const period = parseMonth(raw);
  if (!period) notFound();
  const data = await loadGstMonth(period.month);
  if (!data) notFound();
  const b = build(data);
  const counts: Record<string, number> = {
    "gst-shops": b.b2b.length,
    "non-gst-shops": b.b2c.length + b.b2cl.length,
    "credit-notes": data.credit_notes.length,
    cancelled: b.cancelled.length,
    purchases: data.purchases.length + data.purchase_returns.length,
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">GST filing</h1>
          <p className="mt-1 text-sm text-text-2">
            {monthLabel(period.month)} · CONQRETE · GSTIN <span className="font-mono">{data.company?.gstin ?? "not set"}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={`/api/gst/${period.month}/xlsx`} download className={fileLink}><FileDown className="size-4" aria-hidden /> Excel</a>
          <a href={`/api/gst/${period.month}/json`} download className={fileLink}><FileDown className="size-4" aria-hidden /> GSTR-1 file</a>
        </div>
      </div>
      <MonthForm month={period.month} />
      {b.warnings.length > 0 && (
        <div className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <div className="mb-1 flex items-center gap-2 font-medium"><AlertTriangle className="size-4 shrink-0" aria-hidden /> Check before filing</div>
          <ul className="list-disc space-y-0.5 pl-6">{b.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}
      <Tabs items={GST_TABS.map((t) => ({ href: `/gst/${period.month}/${t.key}`, label: t.label, count: counts[t.key] }))} />
      {children}
    </>
  );
}
