import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FileDown } from "lucide-react";
import { Alert } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { Tabs } from "@/components/tabs";
import { build, loadGstMonth, monthLabel, parseMonth } from "@/lib/gst-returns";
import { GST_ROLES, canDownloadReturns, gstTabsFor } from "../tabs";
import { MonthForm } from "../month-form";

export const metadata: Metadata = { title: "GST filing" };

const fileLink = "inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-surface px-4 text-sm font-medium hover:bg-slate-50";

// GST filing: one month of the GST brands' documents (non-GST brands are left out), the
// month box, the two downloads (CA and office) and the tabs this role has.
export default async function GstMonthLayout({ children, params }: { children: React.ReactNode; params: Promise<{ month: string }> }) {
  const { profile } = await requireRole(...GST_ROLES);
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
    send: new Set([...b.b2b, ...b.b2c, ...b.b2cl].map((i) => i.retailer_id)
      .concat(data.credit_notes.filter((c) => c.status === "issued").map((c) => c.retailer_id))).size,
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">GST filing</h1>
          <p className="mt-1 text-sm text-text-2">
            {monthLabel(period.month)} · GST brands only · GSTIN <span className="font-mono">{data.company?.gstin ?? "not set"}</span>
          </p>
        </div>
        {canDownloadReturns(profile.role) && (
          <div className="flex flex-wrap gap-2">
            <a href={`/api/gst/${period.month}/xlsx`} download className={fileLink}><FileDown className="size-4" aria-hidden /> Excel</a>
            <a href={`/api/gst/${period.month}/json`} download className={fileLink}><FileDown className="size-4" aria-hidden /> GSTR-1 file</a>
          </div>
        )}
      </div>
      <Tabs items={gstTabsFor(profile.role).map((t) => ({ href: `/gst/${period.month}/${t.key}`, label: t.label, count: counts[t.key] }))} />
      <MonthForm month={period.month} />
      {b.warnings.length > 0 && (
        <div className="mb-4">
          <Alert tone="amber">
            <div className="mb-1 font-medium">Check before filing</div>
            <ul className="list-disc space-y-0.5 pl-5">{b.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          </Alert>
        </div>
      )}
      {children}
    </>
  );
}
