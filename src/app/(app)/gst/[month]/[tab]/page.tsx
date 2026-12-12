import { notFound } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { requireRole } from "@/lib/auth";
import { date, inr } from "@/lib/format";
import { Badge, Card } from "@/components/ui";
import { B2CL_LIMIT, build, loadGstMonth, monthLabel, parseMonth, type GstCreditNote, type GstInvoice, type Totals } from "@/lib/gst-returns";
import { GST_ROLES, gstTabsFor, type GstTab } from "../../tabs";
import { SendToShops, type ShopToSend } from "../../send-to-shops";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

const th = "px-3 py-2.5";
const td = "px-3 py-2.5";
const num = "tabular px-3 py-2.5 text-right whitespace-nowrap";

function pdfLink(kind: "invoice" | "credit-note" | "purchase-order", id: string, label: string) {
  return <a href={`/api/pdf/${kind}/${id}`} target="_blank" rel="noopener" className="font-mono font-medium hover:underline">{label}</a>;
}

function Summary({ what, t }: { what: string; t: Totals }) {
  return (
    <div className="mb-3 text-sm text-slate-500">
      {t.count} {what} · taxable <span className="tabular font-medium text-slate-900">{inr(t.taxable)}</span> · CGST{" "}
      <span className="tabular font-medium text-slate-900">{inr(t.cgst)}</span> · SGST <span className="tabular font-medium text-slate-900">{inr(t.sgst)}</span>
      {t.igst !== 0 && <> · IGST <span className="tabular font-medium text-slate-900">{inr(t.igst)}</span></>} · total{" "}
      <span className="tabular font-medium text-slate-900">{inr(t.total)}</span>
    </div>
  );
}

function AmountHead() {
  return (
    <>
      <th className={`${th} text-right`}>Taxable</th><th className={`${th} text-right`}>CGST</th>
      <th className={`${th} text-right`}>SGST</th><th className={`${th} text-right`}>IGST</th><th className="px-4 py-2.5 text-right">Total</th>
    </>
  );
}

function Amounts({ r }: { r: { taxable: number; cgst: number; sgst: number; igst_amt: number; total: number } }) {
  return (
    <>
      <td className={num}>{inr(r.taxable)}</td><td className={num}>{inr(r.cgst)}</td><td className={num}>{inr(r.sgst)}</td>
      <td className={num}>{inr(r.igst_amt)}</td><td className="tabular px-4 py-2.5 text-right font-medium whitespace-nowrap">{inr(r.total)}</td>
    </>
  );
}

const tableHead = "border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500";

function InvoiceTable({ rows, withGstin, empty }: { rows: GstInvoice[]; withGstin: boolean; empty: string }) {
  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className={tableHead}>
          <tr><th className="px-4 py-2.5">Invoice</th><th className={th}>Shop</th><th className={th}>Place of supply</th><AmountHead /></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 && <tr><td colSpan={8}><EmptyState art="receipt" title={empty}>Pick another month above.</EmptyState></td></tr>}
          {rows.map((i) => (
            <tr key={i.id} className="hover:bg-slate-50">
              <td className="px-4 py-2.5">{pdfLink("invoice", i.id, i.no)}<div className="text-xs text-slate-500">{date(i.date)}</div></td>
              <td className={td}>
                {i.shop}
                <div className="text-xs text-slate-500">
                  {withGstin ? <span className="font-mono">{i.gstin}</span> : i.city}
                  {!withGstin && i.igst && i.total > B2CL_LIMIT && <span className="ml-2"><Badge tone="amber" icon={false}>B2C Large</Badge></span>}
                </div>
              </td>
              <td className={`${td} font-mono`}>{i.pos}</td>
              <Amounts r={i} />
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function CreditNoteTable({ rows, empty }: { rows: GstCreditNote[]; empty: string }) {
  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className={tableHead}>
          <tr><th className="px-4 py-2.5">Credit note</th><th className={th}>Against invoice</th><th className={th}>Shop</th><AmountHead /></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 && <tr><td colSpan={8}><EmptyState art="receipt" title={empty}>Pick another month above.</EmptyState></td></tr>}
          {rows.map((c) => (
            <tr key={c.id} className="hover:bg-slate-50">
              <td className="px-4 py-2.5">
                {pdfLink("credit-note", c.id, c.no)}
                <div className="text-xs text-slate-500">{date(c.date)}{c.status === "cancelled" && <span className="ml-2"><Badge tone="slate">Cancelled</Badge></span>}</div>
              </td>
              <td className={td}><span className="font-mono">{c.invoice_no}</span><div className="text-xs text-slate-500">{date(c.invoice_date)}</div></td>
              <td className={td}>
                {c.shop}
                <div className="text-xs text-slate-500">{c.gstin ? <span className="font-mono">{c.gstin}</span> : "No GST number"}</div>
              </td>
              <Amounts r={c} />
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

export default async function GstTabPage({ params }: { params: Promise<{ month: string; tab: string }> }) {
  const { profile, tenant } = await requireRole(...GST_ROLES);
  const { month: raw, tab } = await params;
  const period = parseMonth(raw);
  if (!period || !gstTabsFor(profile.role).some((t) => t.key === tab)) notFound();
  const data = await loadGstMonth(period.month);
  if (!data) notFound();
  const b = build(data);
  const label = monthLabel(period.month);

  switch (tab as GstTab) {
    case "send": {
      // One row per shop with issued GST bills (or credit notes) this month.
      const rows = new Map<string, ShopToSend>();
      const row = (id: string, shop: string, gstin: string | null) => {
        if (!rows.has(id)) rows.set(id, { retailerId: id, shop, gstin, mobile: null, bills: 0, creditNotes: 0, total: 0, sentOn: null, sentBy: null });
        return rows.get(id)!;
      };
      for (const i of [...b.b2b, ...b.b2cl, ...b.b2c]) { const r = row(i.retailer_id, i.shop, i.gstin); r.bills += 1; r.total += i.total; }
      for (const c of [...b.cdnr, ...b.cdnur, ...b.cnB2c]) row(c.retailer_id, c.shop, c.gstin).creditNotes += 1;
      const ids = [...rows.keys()];
      if (ids.length) {
        const supabase = await createClient();
        // Mobile numbers with the staff member's own access; when each shop's
        // month was last opened in WhatsApp from its saved link (share_links,
        // written by shareOnWhatsApp; read for this business only).
        const [{ data: shops }, { data: links }, { data: people }] = await Promise.all([
          supabase.from("retailers").select("id, mobile").in("id", ids),
          sentLinks(tenant.id, period.month),
          supabase.from("tenant_people").select("id, full_name"),
        ]);
        for (const r of shops ?? []) if (rows.has(r.id)) rows.get(r.id)!.mobile = r.mobile;
        const names = new Map((people ?? []).map((p) => [p.id as string, p.full_name as string]));
        for (const l of links ?? []) {
          const id = l.path.split("/")[2];
          const r = rows.get(id);
          if (r && (!r.sentOn || l.created_at > r.sentOn)) { r.sentOn = l.created_at; r.sentBy = names.get(l.created_by ?? "") ?? null; }
        }
      }
      const list = [...rows.values()].sort((x, y) => y.total - x.total || x.shop.localeCompare(y.shop));
      return <SendToShops shops={list} month={period.month} monthName={label} company={data.company?.legal_name ?? ""} />;
    }
    case "gst-shops":
      return (
        <>
          <Summary what="invoices to shops with a GST number (B2B)" t={b.totals.b2b} />
          <InvoiceTable rows={b.b2b} withGstin empty={`No invoices to shops with a GST number in ${label}`} />
        </>
      );
    case "non-gst-shops":
      return (
        <>
          <Summary what="invoices to shops without a GST number (B2C)" t={b.totals.b2c} />
          <InvoiceTable rows={[...b.b2cl, ...b.b2c].sort((x, y) => x.date.localeCompare(y.date) || x.no.localeCompare(y.no))} withGstin={false} empty={`No invoices to shops without a GST number in ${label}`} />
        </>
      );
    case "credit-notes": {
      const issued = data.credit_notes.filter((c) => c.status === "issued");
      const t = { ...b.totals.cdnr, count: issued.length };
      for (const k of ["taxable", "cgst", "sgst", "igst", "total"] as const) t[k] = Math.round((b.totals.cdnr[k] + b.totals.cnB2c[k]) * 100) / 100;
      return (
        <>
          <Summary what="credit notes issued" t={t} />
          <CreditNoteTable rows={data.credit_notes} empty={`No credit notes in ${label}`} />
        </>
      );
    }
    case "cancelled":
      return (
        <>
          <div className="mb-3 text-sm text-slate-500">{b.cancelled.length} cancelled invoices · counted in the documents issued (Table 13), not in sales</div>
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className={tableHead}>
                <tr><th className="px-4 py-2.5">Invoice</th><th className={th}>Shop</th><th className={th}>Reason</th><th className="px-4 py-2.5 text-right">Total</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {b.cancelled.length === 0 && <tr><td colSpan={4}><EmptyState art="receipt" title={`No cancelled invoices in ${label}`}>Pick another month above.</EmptyState></td></tr>}
                {b.cancelled.map((i) => (
                  <tr key={i.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">{pdfLink("invoice", i.id, i.no)}<div className="text-xs text-slate-500">{date(i.date)}</div></td>
                    <td className={td}>{i.shop}<div className="text-xs text-slate-500">{i.gstin ? <span className="font-mono">{i.gstin}</span> : "No GST number"}</div></td>
                    <td className={td}>{i.cancel_reason ?? "—"}</td>
                    <td className="tabular px-4 py-2.5 text-right whitespace-nowrap text-slate-400 line-through">{inr(i.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      );
    case "purchases":
      return (
        <>
          <Summary what="purchase bills" t={b.totals.purchases} />
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className={tableHead}>
                <tr><th className="px-4 py-2.5">Supplier bill</th><th className={th}>Supplier</th><th className={th}>Our ref.</th><AmountHead /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.purchases.length === 0 && <tr><td colSpan={8}><EmptyState art="receipt" title={`No purchase bills in ${label}`}>Pick another month above.</EmptyState></td></tr>}
                {data.purchases.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5"><span className="font-mono font-medium">{p.bill_no}</span><div className="text-xs text-slate-500">{date(p.bill_date)}</div></td>
                    <td className={td}>{p.supplier}<div className="text-xs text-slate-500">{p.gstin ? <span className="font-mono">{p.gstin}</span> : "No GST number"}</div></td>
                    <td className={td}>{pdfLink("purchase-order", p.id, p.no)}</td>
                    <Amounts r={p} />
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          {data.purchase_returns.length > 0 && (
            <>
              <h2 className="mt-8 mb-3 font-semibold">Returns to suppliers</h2>
              <Summary what="returns" t={b.totals.returns} />
              <Card className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className={tableHead}>
                    <tr><th className="px-4 py-2.5">Return</th><th className={th}>Supplier</th><th className={th}>Supplier bill</th><AmountHead /></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.purchase_returns.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5"><span className="font-mono font-medium">{r.no}</span><div className="text-xs text-slate-500">{date(r.date)}</div></td>
                        <td className={td}>{r.supplier}<div className="text-xs text-slate-500">{r.gstin ? <span className="font-mono">{r.gstin}</span> : "No GST number"}</div></td>
                        <td className={td}><span className="font-mono">{r.bill_no}</span><div className="text-xs text-slate-500">{date(r.bill_date)}</div></td>
                        <Amounts r={r} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </>
          )}
        </>
      );
  }
}

// When each shop's month was opened in WhatsApp (share_links holds the saved
// links; read with the server key, for this business only). Optional: without
// the key (branch previews have none) the list still shows, without "sent on".
async function sentLinks(tenantId: string, month: string): Promise<{ data: { path: string; created_at: string; created_by: string | null }[] }> {
  try {
    const { data } = await createAdminClient().from("share_links").select("path, created_at, created_by")
      .eq("tenant_id", tenantId).like("path", `${tenantId}/gst-month/%/GST_invoices_${month}_%`);
    return { data: data ?? [] };
  } catch (e) {
    console.warn("GST send: could not read share links", (e as Error).message);
    return { data: [] };
  }
}
