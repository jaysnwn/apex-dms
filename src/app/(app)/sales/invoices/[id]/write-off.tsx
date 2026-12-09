"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Eraser, Undo2 } from "lucide-react";
import { Alert, Button, Input, Label, cn } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { inr } from "@/lib/format";
import { WRITE_OFF_REASONS, type WriteOffReason } from "@/lib/write-off";
import { undoWriteOff, writeOffInvoice } from "../../actions";

// Super Admin: clear what is left on an invoice without a payment.
export function WriteOffButton({ invoiceId, invoiceNo, balance }: { invoiceId: string; invoiceNo: string; balance: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(String(balance));
  const [reason, setReason] = useState<WriteOffReason | null>(balance <= 10 ? "rounding" : null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const amt = Math.round(Number(amount) * 100) / 100;
  const amountOk = amt > 0 && amt <= balance;
  const ready = amountOk && reason !== null && (reason !== "other" || note.trim() !== "");

  return (
    <>
      <Button variant="secondary" onClick={() => { setError(null); setOpen(true); }}><Eraser className="size-4" /> Write off</Button>
      {open && (
        <Dialog title={`Write off on ${invoiceNo}`} onClose={() => setOpen(false)}>
          <p className="mb-4 text-sm text-slate-600">
            Still to pay: <span className="tabular font-semibold text-slate-900">{inr(balance)}</span>. The amount you write off is cleared
            without a payment. The invoice, its GST and its stock stay as billed.
          </p>
          <div className="grid gap-4">
            <div>
              <Label htmlFor="wo-amount">Amount to write off</Label>
              <div className="flex gap-2">
                <Input id="wo-amount" type="number" inputMode="decimal" min={0.01} max={balance} step="0.01" value={amount}
                  onChange={(e) => setAmount(e.target.value)} className="max-w-40" />
                {amt !== balance && <Button variant="secondary" onClick={() => setAmount(String(balance))}>Whole {inr(balance)}</Button>}
              </div>
              {amount !== "" && !amountOk && <p className="mt-1 text-xs text-red-700">Enter more than ₹0 and no more than {inr(balance)}.</p>}
            </div>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">Reason</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {(Object.keys(WRITE_OFF_REASONS) as WriteOffReason[]).map((k) => (
                  <label key={k} className={cn("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-sm",
                    reason === k ? "border-primary bg-primary/5 font-medium" : "border-slate-300 hover:bg-slate-50")}>
                    <input type="radio" name="wo-reason" value={k} checked={reason === k} onChange={() => setReason(k)} className="size-4 accent-primary" />
                    {WRITE_OFF_REASONS[k]}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <Label htmlFor="wo-note" hint={reason === "other" ? "Needed for Other" : "Optional"}>Note</Label>
              <Input id="wo-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. given to a friend at Diwali" />
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500">Shown on the invoice and the shop&apos;s statement with your name. You can undo it later.</p>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={pending || !ready} onClick={() => start(async () => {
              const r = await writeOffInvoice(invoiceId, amt, reason as WriteOffReason, note);
              if (r.error) return setError(r.error);
              setOpen(false); router.refresh();
            })}>{pending ? "Saving…" : amountOk ? `Write off ${inr(amt)}` : "Write off"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

// Super Admin: undo a write-off; the invoice owes that amount again.
export function UndoWriteOff({ id, invoiceId, label }: { id: string; invoiceId: string; label: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 text-xs font-medium text-accent-700 hover:underline">
        <Undo2 className="size-3.5" /> Undo
      </button>
      {open && (
        <Dialog title="Undo write-off" onClose={() => setOpen(false)}>
          <p className="mb-3 text-sm text-slate-600">{label} will be owed again on this invoice.</p>
          <Label htmlFor="wo-undo">Reason</Label>
          <Input id="wo-undo" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. shop agreed to pay" />
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={pending || !reason.trim()} onClick={() => start(async () => {
              const r = await undoWriteOff(id, invoiceId, reason);
              if (r.error) return setError(r.error);
              setOpen(false); router.refresh();
            })}>{pending ? "Saving…" : "Undo write-off"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
