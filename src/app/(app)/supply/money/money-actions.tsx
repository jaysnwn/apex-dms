"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Ban, Link2 } from "lucide-react";
import { Alert, Button, Input, Label, Select, Textarea } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { CURRENCY_SIGN } from "@/lib/status";
import { applySupplyPayment, cancelSupplyBill, cancelSupplyPayment } from "../actions";

function useDone() {
  const router = useRouter();
  const pathname = usePathname();
  return () => { router.replace(pathname); router.refresh(); };
}

export function CancelMoneyButton({ id, kind }: { id: string; kind: "bill" | "payment" }) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const bill = kind === "bill";
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}><Ban className="size-4" /> Cancel</Button>
      {open && (
        <Dialog title={bill ? "Cancel bill" : "Cancel payment"} onClose={() => setOpen(false)}>
          <p className="mb-3 text-sm text-slate-600">
            {bill ? "Shipment costs on this bill become unbilled again." : "The bills it settled become unpaid again for that amount."}
          </p>
          <Label htmlFor="cm-r">Reason</Label>
          <Textarea id="cm-r" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Keep</Button>
            <Button variant="danger" disabled={pending || !reason.trim()} onClick={() => start(async () => {
              const res = bill ? await cancelSupplyBill(id, reason) : await cancelSupplyPayment(id, reason);
              if (res.error) setError(res.error); else { setOpen(false); done(); }
            })}>{pending ? "Saving…" : bill ? "Cancel bill" : "Cancel payment"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

// Use what is left of a payment (an advance) for one of the supplier's open bills.
export function ApplyAdvanceButton({ paymentId, currency, left, bills }: {
  paymentId: string; currency: string; left: number;
  bills: { id: string; billNo: string; balanceFc: number }[];
}) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [billId, setBillId] = useState(bills[0]?.id ?? "");
  const bill = bills.find((b) => b.id === billId);
  const [amount, setAmount] = useState(bill ? String(Math.min(left, bill.balanceFc)) : "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button className="bg-primary hover:bg-primary-hover" onClick={() => setOpen(true)}><Link2 className="size-4" /> Use for a bill</Button>
      {open && (
        <Dialog title="Use the advance for a bill" onClose={() => setOpen(false)}>
          <div className="space-y-3">
            <div>
              <Label htmlFor="ap-b">Bill</Label>
              <Select id="ap-b" value={billId} onChange={(e) => {
                setBillId(e.target.value);
                const b = bills.find((x) => x.id === e.target.value);
                if (b) setAmount(String(Math.min(left, b.balanceFc)));
              }}>
                {bills.map((b) => <option key={b.id} value={b.id}>{b.billNo} · {CURRENCY_SIGN[currency]}{b.balanceFc.toLocaleString("en-IN")} left</option>)}
              </Select>
            </div>
            <div>
              <Label htmlFor="ap-a" hint={`up to ${CURRENCY_SIGN[currency]}${left.toLocaleString("en-IN")}`}>Amount ({CURRENCY_SIGN[currency]})</Label>
              <Input id="ap-a" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="tabular" />
            </div>
          </div>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button className="bg-primary hover:bg-primary-hover" disabled={pending || !billId || !(Number(amount) > 0)} onClick={() => start(async () => {
              const res = await applySupplyPayment(paymentId, billId, Number(amount));
              if (res.error) setError(res.error); else { setOpen(false); done(); }
            })}>{pending ? "Saving…" : "Use for this bill"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
