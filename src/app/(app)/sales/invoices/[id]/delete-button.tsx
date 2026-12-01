"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Alert, Button, Input, Label } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { inr } from "@/lib/format";
import { deleteInvoice } from "../../actions";

// Super Admin: delete an invoice permanently. The dialog says what will be undone,
// and the invoice number has to be typed to confirm.
export function DeleteInvoiceButton({
  invoiceId, invoiceNo, dispatched, paid, returns, gstBrand,
}: {
  invoiceId: string;
  invoiceNo: string;
  dispatched: boolean;
  paid: number;
  returns: number;
  gstBrand: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const matches = typed.trim().toUpperCase() === invoiceNo.toUpperCase();
  return (
    <>
      <Button variant="ghost" className="text-red-700 hover:bg-red-50" onClick={() => { setTyped(""); setReason(""); setError(null); setOpen(true); }}>
        <Trash2 className="size-4" /> Delete invoice
      </Button>
      {open && (
        <Dialog title={`Delete invoice ${invoiceNo}`} onClose={() => setOpen(false)}>
          <p className="mb-2 text-sm text-slate-600">The invoice is removed from invoices, the shop&apos;s statement, outstanding and reports. This cannot be undone.</p>
          <ul className="mb-3 list-disc space-y-1 pl-5 text-sm text-slate-600">
            <li>{dispatched ? "Items that left the warehouse and did not come back go back into its stock." : "Not dispatched: the reserved stock is freed."}</li>
            {paid > 0 && <li>{inr(paid)} paid on it goes to the shop&apos;s other unpaid bills, oldest first; the rest becomes shop credit.</li>}
            {returns > 0 && <li>Its {returns === 1 ? "return is" : `${returns} returns are`} deleted with it.</li>}
            <li>The quotation behind it is deleted too. The number {invoiceNo} is never used again.</li>
          </ul>
          {gstBrand && (
            <div className="mb-3"><Alert tone="amber">GST invoice: if it was sent to the shop or filed in GSTR-1, a return is usually the safer correction. Deleted numbers are listed under Deleted invoices for your filing.</Alert></div>
          )}
          <div className="grid gap-3">
            <div><Label htmlFor="del-reason">Reason</Label><Input id="del-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. duplicate bill" autoFocus /></div>
            <div><Label htmlFor="del-confirm">Type <span className="font-mono">{invoiceNo}</span> to confirm</Label><Input id="del-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="font-mono" /></div>
          </div>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Keep invoice</Button>
            <Button variant="danger" disabled={pending || !reason.trim() || !matches} onClick={() => start(async () => {
              const r = await deleteInvoice(invoiceId, typed, reason);
              if (r.error) return setError(r.error);
              router.push(`/sales/invoices?deleted=${encodeURIComponent(invoiceNo)}`);
            })}>{pending ? "Deleting…" : "Delete permanently"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
