"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DocButtons } from "@/components/doc-buttons";
import { EmptyState } from "@/components/empty-state";
import { Button, Card, Label, Textarea } from "@/components/ui";
import { date, inr } from "@/lib/format";
import { tenantKey } from "@/lib/supabase/client";

export type ShopToSend = {
  retailerId: string; shop: string; gstin: string | null; mobile: string | null;
  bills: number; creditNotes: number; total: number;
  sentOn: string | null; sentBy: string | null;   // first time WhatsApp was opened with this month's PDF, and by whom
};

// The standard note. {shop}, {month}, {bills}, {total} and {company} are filled in for each shop.
const STANDARD_NOTE =
  "Dear {shop},\n\nYour GST invoices from {company} for {month}: {bills}, total {total}.\nPlease download them from the link below and keep them for your GST records.\n\nThank you,\n{company}";
const NOTE_KEY = "gst-send-note";

function fill(note: string, s: ShopToSend, month: string, company: string) {
  const bills = `${s.bills} bill${s.bills === 1 ? "" : "s"}${s.creditNotes ? ` and ${s.creditNotes} credit note${s.creditNotes === 1 ? "" : "s"}` : ""}`;
  return note
    .replaceAll("{shop}", s.shop).replaceAll("{month}", month).replaceAll("{bills}", bills)
    .replaceAll("{total}", inr(s.total)).replaceAll("{company}", company);
}

// GST filing → Send to shops: one note for the month, and per shop a WhatsApp
// button that opens the shop's chat with the note and one PDF of all its GST
// bills of the month (the PDF link goes below the note). The note is kept on
// this device for next month.
export function SendToShops({ shops, month, monthName, company }: { shops: ShopToSend[]; month: string; monthName: string; company: string }) {
  const router = useRouter();
  const [note, setNote] = useState(STANDARD_NOTE);
  useEffect(() => {
    try { const saved = localStorage.getItem(tenantKey(NOTE_KEY)); if (saved) setNote(saved); } catch { /* private mode */ }
  }, []);
  function change(v: string) {
    setNote(v);
    try { localStorage.setItem(tenantKey(NOTE_KEY), v); } catch { /* private mode */ }
  }
  const sent = shops.filter((s) => s.sentOn).length;

  return (
    <>
      <Card className="mb-4 p-4">
        <Label htmlFor="gst-note" hint="{shop} {month} {bills} {total} {company} are filled in">Note sent with the bills</Label>
        <Textarea id="gst-note" rows={6} value={note} onChange={(e) => change(e.target.value)} />
        {note !== STANDARD_NOTE && (
          <div className="mt-2"><Button type="button" variant="secondary" size="sm" onClick={() => change(STANDARD_NOTE)}>Use the standard note</Button></div>
        )}
      </Card>

      <div className="mb-3 text-sm text-slate-500">
        {shops.length} shops with GST bills in {monthName} · WhatsApp opened for <span className="tabular font-medium text-slate-900">{sent}</span>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr>
              <th className="px-4 py-2.5">Shop</th><th className="px-3 py-2.5">Mobile</th><th className="px-3 py-2.5 text-right">Bills</th>
              <th className="px-3 py-2.5 text-right">Total</th><th className="px-3 py-2.5">WhatsApp opened</th><th className="px-4 py-2.5"><span className="sr-only">Send</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shops.length === 0 && <tr><td colSpan={6}><EmptyState art="receipt" title={`No GST bills in ${monthName}`}>Pick another month above.</EmptyState></td></tr>}
            {shops.map((s) => (
              <tr key={s.retailerId} className="hover:bg-slate-50">
                <td className="px-4 py-2.5">
                  {s.shop}
                  <div className="text-xs text-slate-500">{s.gstin ? <span className="font-mono">{s.gstin}</span> : "No GST number"}</div>
                </td>
                <td className="tabular px-3 py-2.5 whitespace-nowrap">
                  {s.mobile ? <a href={`tel:${s.mobile}`} className="hover:underline">{s.mobile}</a> : <span className="text-xs text-slate-500 whitespace-normal">No mobile number saved for this shop: WhatsApp will ask whom to send it to.</span>}
                </td>
                <td className="tabular px-3 py-2.5 text-right whitespace-nowrap">{s.bills}{s.creditNotes > 0 && <div className="text-xs text-slate-500">+{s.creditNotes} credit note{s.creditNotes === 1 ? "" : "s"}</div>}</td>
                <td className="tabular px-3 py-2.5 text-right font-medium whitespace-nowrap">{inr(s.total)}</td>
                <td className="px-3 py-2.5 text-xs text-slate-500 whitespace-nowrap">{s.sentOn ? <>{date(s.sentOn)}{s.sentBy && <div>{s.sentBy}</div>}</> : "—"}</td>
                <td className="px-4 py-2.5">
                  <DocButtons kind="gst-month" id={s.retailerId} query={`month=${month}`} size="sm" message={fill(note, s, monthName, company)} onShared={() => router.refresh()} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
