"use client";

import { useState, useTransition, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import * as m from "motion/react-m";
import { ChevronDown } from "lucide-react";
import { cn } from "@/components/ui";
import { Skeleton } from "@/components/skeleton";
import { inr, qty } from "@/lib/format";
import { duration, ease } from "@/lib/motion";
import { invoiceQuickView, type QuickViewLine } from "../actions";

// One invoice in the list. A click on the row (anywhere but a link) opens its items
// underneath, without leaving the list; the invoice number still opens the invoice.
export function QuickViewRow({ id, invoiceNo, cols, className, children }: { id: string; invoiceNo: string; cols: number; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<QuickViewLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, start] = useTransition();

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !lines) {
      setError(null);
      start(async () => {
        const r = await invoiceQuickView(id);
        if (r.error) setError(r.error);
        else setLines(r.lines ?? []);
      });
    }
  }
  function onRow(e: MouseEvent<HTMLTableRowElement>) {
    if ((e.target as HTMLElement).closest("a, button")) return;
    if (window.getSelection()?.toString()) return; // selecting text to copy
    toggle();
  }

  return (
    <>
      <tr onClick={onRow} className={cn("cursor-pointer", className, open && "bg-slate-50")}>
        <td className="w-10 py-2.5 pl-2 align-top">
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            aria-controls={`items-${id}`}
            aria-label={`${open ? "Hide" : "Show"} items of ${invoiceNo}`}
            title={open ? "Hide items" : "Show items"}
            className="grid size-7 place-items-center rounded-full text-text-2 hover:bg-sunken hover:text-text"
          >
            <ChevronDown className={cn("size-4 transition-transform duration-200", open && "rotate-180")} aria-hidden />
          </button>
        </td>
        {children}
      </tr>
      {open && (
        <tr id={`items-${id}`} className="bg-slate-50">
          <td colSpan={cols} className="px-3 pt-0 pb-3 sm:pl-12">
            <m.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0, transition: { duration: duration.fast, ease: ease.out } }}
              // On a phone the invoice table scrolls sideways; the items stay in view.
              className="sticky left-3 max-w-[calc(100vw-3.5rem)] overflow-hidden rounded-lg border border-slate-200 bg-surface sm:static sm:max-w-none"
            >
              {loading || (!lines && !error) ? (
                <div role="status" aria-live="polite" className="space-y-2 p-3">
                  <span className="sr-only">Loading items</span>
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
              ) : error ? (
                <p className="p-3 text-sm text-red-700">{error}</p>
              ) : lines && lines.length === 0 ? (
                <p className="p-3 text-sm text-slate-500">No items on this invoice.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Product</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Rate</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lines?.map((l) => (
                      <tr key={l.id}>
                        <td className="px-3 py-2">
                          <div className="font-medium">{l.product_name}</div>
                          <div className="font-mono text-xs text-slate-500">{l.sku}</div>
                        </td>
                        <td className="tabular px-3 py-2 text-right whitespace-nowrap">{qty(l.qty)} {l.unit_code}</td>
                        <td className="tabular px-3 py-2 text-right whitespace-nowrap">
                          {inr(l.unit_price)}
                          {l.price_mode !== "inclusive" && l.gst_rate > 0 && <div className="text-xs text-slate-500">+ {qty(l.gst_rate)}% GST</div>}
                          {l.discount_pct > 0 && <div className="text-xs text-slate-500">{qty(l.discount_pct)}% off</div>}
                        </td>
                        <td className="tabular px-3 py-2 text-right font-medium whitespace-nowrap">{inr(l.line_total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <div className="border-t border-slate-200 px-3 py-2 text-right">
                <Link href={`/sales/invoices/${id}`} className="text-sm font-medium text-accent-700 hover:underline">Open invoice</Link>
              </div>
            </m.div>
          </td>
        </tr>
      )}
    </>
  );
}
