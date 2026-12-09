"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import * as m from "motion/react-m";
import { AlertTriangle, FileCheck2, Receipt } from "lucide-react";
import { askConfirm } from "@/components/confirm";
import { inr } from "@/lib/format";
import { spring } from "@/lib/motion";
import { SuccessCheck } from "@/components/anim/success-check";
import { makeInvoice, type InvoiceResult } from "./actions";
import { ShareToShop } from "./share-to-shop";

// "Make invoice now": the salesman's own quotation becomes an invoice on the
// spot. The database runs the office's checks (stock, credit limit, shop on
// hold, GST details) and never lets him override one; if a check stops it, the
// quotation simply stays with the office.
export function InvoiceNow({ orderId, orderNo, shop, mobile, total, brand }: { orderId: string; orderNo: string; shop: string; mobile: string | null; total: number; brand?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<InvoiceResult | null>(null);

  async function go() {
    if (!navigator.onLine) {
      setRes({ error: "No internet. An invoice needs the live stock, so try again when you are online.", reason: "other" });
      return;
    }
    const ok = await askConfirm(`Make the invoice for ${shop}${brand ? ` (${brand})` : ""} for ${inr(total, { decimals: false })}? Stock is reserved and the shop owes this amount from today.`, { confirmLabel: "Make invoice" });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await makeInvoice(orderId);
      setRes(r);
      if (r.ok) router.refresh();
    } catch {
      setRes({ error: "Network problem. Check the internet and tap again (it will never make two invoices).", reason: "other" });
    } finally {
      setBusy(false);
    }
  }

  if (res?.ok && res.invoiceId) {
    return (
      <m.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={spring.gentle} className="space-y-3 rounded-2xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
        <div className="flex items-center gap-3">
          <span className="grid size-12 place-items-center rounded-full bg-emerald-100 text-emerald-700"><SuccessCheck className="size-9" /></span>
          <div className="min-w-0">
            <div className="font-bold text-emerald-900">Invoice made</div>
            <div className="font-mono text-sm text-emerald-800">{res.invoiceNo}</div>
            <div className="tabular text-sm text-emerald-800">{inr(res.total ?? total, { decimals: false })} · {shop}</div>
          </div>
        </div>
        <ShareToShop kind="invoice" id={res.invoiceId} shop={shop} mobile={mobile} label={`Invoice ${res.invoiceNo}`} compact />
        <p className="text-xs text-emerald-800">The warehouse sees it for dispatch now.</p>
      </m.div>
    );
  }

  return (
    <div className="space-y-2">
      <button onClick={go} disabled={busy} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 text-lg font-bold text-white shadow-md active:scale-[0.99] disabled:opacity-70">
        {busy ? <><Receipt className="size-5 animate-pulse" /> Making invoice…</> : <><FileCheck2 className="size-5" /> Make invoice now · {inr(total, { decimals: false })}</>}
      </button>
      {res?.error && (
        <div className="flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            {res.error}
            {(res.reason === "stock" || res.reason === "credit" || res.reason === "hold" || res.reason === "off") && (
              <span className="mt-1 block text-xs text-red-800">
                {res.reason === "stock" ? "Edit the quotation to fewer pieces, or leave it for the office." : res.reason === "credit" ? "Collect a payment first, or leave it for a Manager to approve." : "The quotation stays with the office (order " + orderNo.split("/").pop() + ")."}
              </span>
            )}
          </span>
        </div>
      )}
    </div>
  );
}
