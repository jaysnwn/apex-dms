"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays } from "lucide-react";
import { Alert, Button, Input, Label } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { addDays, todayIST } from "@/lib/gst";
import { date as fmtDate } from "@/lib/format";
import { changePurchaseDates } from "../actions";

// Manager / Super Admin: correct a received bill's dates. The due date follows the bill date.
export function PurchaseDatesButton({ purchaseId, billDate, receivedDate, creditDays }: { purchaseId: string; billDate: string; receivedDate: string; creditDays: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [bill, setBill] = useState(billDate);
  const [recv, setRecv] = useState(receivedDate);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const today = todayIST();
  const unchanged = bill === billDate && recv === receivedDate;
  return (
    <>
      <Button variant="secondary" onClick={() => { setBill(billDate); setRecv(receivedDate); setReason(""); setError(null); setOpen(true); }}>
        <CalendarDays className="size-4" /> Change dates
      </Button>
      {open && (
        <Dialog title="Change bill dates" onClose={() => setOpen(false)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="pd-bill" hint={`Now ${fmtDate(billDate)}`}>Bill date</Label><Input id="pd-bill" type="date" max={today} value={bill} onChange={(e) => setBill(e.target.value)} /></div>
            <div><Label htmlFor="pd-recv" hint={`Now ${fmtDate(receivedDate)}`}>Received on</Label><Input id="pd-recv" type="date" max={today} value={recv} onChange={(e) => setRecv(e.target.value)} /></div>
            <div><Label>New due date</Label><div className="flex h-10 items-center font-semibold">{bill ? fmtDate(addDays(bill, creditDays)) : "—"}</div></div>
            <div className="sm:col-span-2"><Label htmlFor="pd-reason">Reason</Label><Input id="pd-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. bill date typed wrong" /></div>
          </div>
          <p className="mt-2 text-xs text-slate-500">The stock and amounts stay as they are; payments stay applied to this bill. The change is logged with your name and reason.</p>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={pending || !reason.trim() || !bill || !recv || unchanged || bill > today || recv > today} onClick={() => start(async () => {
              const r = await changePurchaseDates(purchaseId, bill, recv, reason);
              if (r.error) return setError(r.error);
              setOpen(false); router.refresh();
            })}>{pending ? "Saving…" : "Save dates"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
