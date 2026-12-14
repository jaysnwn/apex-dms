"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Anchor, Ban, BadgeCheck, FileCheck2, Pencil, Plus, RotateCcw, Ship, Trash2 } from "lucide-react";
import { Alert, Button, Input, Label, Select, Textarea, cn } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { todayIST } from "@/lib/gst";
import { inr } from "@/lib/format";
import { COST_BASIS, CURRENCY_LABEL, CURRENCY_SIGN, SHIPMENT_COST_TYPE } from "@/lib/status";
import { cancelShipment, deleteShipmentCost, finalizeShipmentCosts, moveShipment, saveShipmentCost } from "./actions";

function useDone() {
  const router = useRouter();
  const pathname = usePathname();
  return () => { router.replace(pathname); router.refresh(); };
}

// Shipped / at port / customs cleared, with the date it happened.
export function ShipmentStepButton({ shipmentId, action, label, primary }: {
  shipmentId: string; action: "in_transit" | "at_port" | "cleared"; label: string; primary?: boolean;
}) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(todayIST());
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const Icon = { in_transit: Ship, at_port: Anchor, cleared: FileCheck2 }[action];
  return (
    <>
      <Button className={primary ? "bg-primary hover:bg-primary-hover" : undefined} variant={primary ? undefined : "secondary"} onClick={() => setOpen(true)}>
        <Icon className="size-4" /> {label}
      </Button>
      {open && (
        <Dialog title={label} onClose={() => setOpen(false)}>
          <div className="space-y-3">
            <div><Label htmlFor="st-on">On</Label><Input id="st-on" type="date" value={on} max={todayIST()} onChange={(e) => setOn(e.target.value)} /></div>
            <div><Label htmlFor="st-note" hint="optional">Note</Label><Textarea id="st-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          </div>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button className="bg-primary hover:bg-primary-hover" disabled={pending || !on} onClick={() => start(async () => {
              const res = await moveShipment(shipmentId, action, on, note || undefined);
              if (res.error) setError(res.error); else { setOpen(false); done(); }
            })}>{pending ? "Saving…" : label}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function CancelShipmentButton({ shipmentId }: { shipmentId: string }) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}><Ban className="size-4" /> Cancel</Button>
      {open && (
        <Dialog title="Cancel shipment" onClose={() => setOpen(false)}>
          <p className="mb-3 text-sm text-slate-600">Its order lines become free to go on another shipment.</p>
          <Label htmlFor="cs-r">Reason</Label>
          <Textarea id="cs-r" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Keep</Button>
            <Button variant="danger" disabled={pending || !reason.trim()} onClick={() => start(async () => {
              const res = await cancelShipment(shipmentId, reason);
              if (res.error) setError(res.error); else { setOpen(false); done(); }
            })}>{pending ? "Saving…" : "Cancel shipment"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export type CostRow = {
  id: string; cost_type: string; vendor_id: string | null; bill_no: string | null; bill_date: string | null;
  currency: string; amount_fc: number; exchange_rate: number | null; basis: string | null; is_estimate: boolean; notes: string | null;
};
type Currency = "INR" | "CNY" | "USD";

const DEFAULT_BASIS: Record<string, string> = { freight: "volume", port: "volume", transport: "weight" };

// Add or change one cost line.
export function CostButton({ shipmentId, cost, vendors, lastRate }: {
  shipmentId: string; cost?: CostRow; vendors: { id: string; name: string }[];
  lastRate: Record<string, number>;
}) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState(cost?.cost_type ?? "freight");
  const [vendorId, setVendorId] = useState(cost?.vendor_id ?? "");
  const [billNo, setBillNo] = useState(cost?.bill_no ?? "");
  const [billDate, setBillDate] = useState(cost?.bill_date ?? "");
  const [currency, setCurrency] = useState<Currency>((cost?.currency as Currency) ?? "INR");
  const [amount, setAmount] = useState(cost ? String(Number(cost.amount_fc)) : "");
  const [rate, setRate] = useState(cost?.exchange_rate ? String(Number(cost.exchange_rate)) : "");
  const [basis, setBasis] = useState(cost?.basis ?? "volume");
  const [estimate, setEstimate] = useState(cost?.is_estimate ?? true);
  const [notes, setNotes] = useState(cost?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const igst = type === "import_igst";
  const fx = currency !== "INR";
  const inrValue = (Number(amount) || 0) * (fx ? Number(rate) || 0 : 1);

  function openDialog() {
    if (!cost) {
      setType("freight"); setVendorId(""); setBillNo(""); setBillDate(""); setCurrency("INR"); setAmount("");
      setRate(""); setBasis("volume"); setEstimate(true); setNotes("");
    }
    setError(null);
    setOpen(true);
  }
  function chooseType(t: string) {
    setType(t);
    if (!cost) setBasis(DEFAULT_BASIS[t] ?? "value");
  }
  function chooseCurrency(c: Currency) {
    setCurrency(c);
    if (c !== "INR" && !rate && lastRate[c]) setRate(String(lastRate[c]));
  }
  function save() {
    setError(null);
    if (!(Number(amount) >= 0) || amount === "") return setError("Enter the amount.");
    if (fx && !(Number(rate) > 0)) return setError(`Enter the ${CURRENCY_LABEL[currency]} rate in rupees.`);
    start(async () => {
      const res = await saveShipmentCost({
        costId: cost?.id ?? null, shipmentId, costType: type, vendorId: vendorId || null, billNo, billDate: billDate || null,
        currency, amount: Number(amount), exchangeRate: fx ? Number(rate) : null, basis: igst ? null : basis, isEstimate: estimate, notes,
      });
      if (res.error) return setError(res.error);
      setOpen(false);
      done();
    });
  }

  return (
    <>
      {cost ? (
        <button type="button" onClick={openDialog} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Change cost"><Pencil className="size-4" /></button>
      ) : (
        <Button variant="secondary" onClick={openDialog}><Plus className="size-4" /> Add cost</Button>
      )}
      {open && (
        <Dialog title={cost ? "Change cost" : "Add cost"} onClose={() => setOpen(false)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor="c-type">Cost</Label>
              <Select id="c-type" value={type} onChange={(e) => chooseType(e.target.value)}>
                {Object.entries(SHIPMENT_COST_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
              {igst && <p className="mt-1 text-xs text-slate-500">Recorded for reference only: IGST paid at import is claimed back as input credit, so it is not added to the cost of the goods.</p>}
            </div>
            <div>
              <Label>Currency</Label>
              <div className="flex h-10 rounded-lg border border-slate-300 p-0.5 text-sm">
                {(["INR", "USD", "CNY"] as Currency[]).map((c) => (
                  <button key={c} type="button" onClick={() => chooseCurrency(c)} className={cn("flex-1 rounded-md px-2", currency === c ? "bg-primary text-on-fill" : "text-slate-600")}>{CURRENCY_LABEL[c]}</button>
                ))}
              </div>
            </div>
            <div><Label htmlFor="c-amt" hint={igst ? "as paid on the Bill of Entry" : "without GST"}>Amount ({CURRENCY_SIGN[currency]})</Label><Input id="c-amt" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="tabular" /></div>
            {fx && <div><Label htmlFor="c-rate" hint={`₹ for ${CURRENCY_SIGN[currency]}1`}>Exchange rate</Label><Input id="c-rate" type="number" min={0} step="0.0001" value={rate} onChange={(e) => setRate(e.target.value)} className="tabular" /></div>}
            {fx && <div className="flex items-end pb-2 text-sm text-slate-600">= <span className="tabular ml-1 font-semibold">{inr(inrValue)}</span></div>}
            {!igst && (
              <div className="sm:col-span-2">
                <Label>Spread over the goods</Label>
                <div className="grid grid-cols-4 rounded-lg border border-slate-300 p-0.5 text-sm">
                  {Object.entries(COST_BASIS).map(([k, v]) => (
                    <button key={k} type="button" onClick={() => setBasis(k)} className={cn("rounded-md px-1 py-1.5", basis === k ? "bg-primary text-on-fill" : "text-slate-600")}>{v.replace("By ", "").replace(/^./, (ch) => ch.toUpperCase())}</button>
                  ))}
                </div>
              </div>
            )}
            <div className="sm:col-span-2">
              <Label htmlFor="c-vendor" hint="optional">Billed by</Label>
              <Select id="c-vendor" value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
                <option value="">—</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </Select>
            </div>
            <div><Label htmlFor="c-bill" hint="optional">Bill no.</Label><Input id="c-bill" value={billNo} onChange={(e) => setBillNo(e.target.value)} /></div>
            <div><Label htmlFor="c-bdate" hint="optional">Bill date</Label><Input id="c-bdate" type="date" value={billDate} max={todayIST()} onChange={(e) => setBillDate(e.target.value)} /></div>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" checked={estimate} onChange={(e) => setEstimate(e.target.checked)} className="size-4" />
              Estimate (a quote, not the final bill)
            </label>
            <div className="sm:col-span-2"><Label htmlFor="c-notes" hint="optional">Notes</Label><Input id="c-notes" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          </div>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button className="bg-primary hover:bg-primary-hover" disabled={pending} onClick={save}>{pending ? "Saving…" : "Save cost"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function DeleteCostButton({ costId }: { costId: string }) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600" aria-label="Remove cost"><Trash2 className="size-4" /></button>
      {open && (
        <Dialog title="Remove this cost?" onClose={() => setOpen(false)}>
          <p className="text-sm text-slate-600">The landed cost of every batch on this shipment is worked out again without it.</p>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Keep</Button>
            <Button variant="danger" disabled={pending} onClick={() => start(async () => {
              const res = await deleteShipmentCost(costId);
              if (res.error) setError(res.error); else { setOpen(false); done(); }
            })}>{pending ? "Removing…" : "Remove"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

// Costs final (or reopen, Super Admin).
export function FinalizeButton({ shipmentId, reopen }: { shipmentId: string; reopen?: boolean }) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button className={reopen ? undefined : "bg-primary hover:bg-primary-hover"} variant={reopen ? "secondary" : undefined} onClick={() => setOpen(true)}>
        {reopen ? <RotateCcw className="size-4" /> : <BadgeCheck className="size-4" />} {reopen ? "Reopen costs" : "Costs final"}
      </Button>
      {open && (
        <Dialog title={reopen ? "Reopen costs" : "Mark costs final"} onClose={() => setOpen(false)}>
          <p className="mb-3 text-sm text-slate-600">
            {reopen
              ? "Costs can be changed again, and the batches go back to estimated cost."
              : "Every batch from this shipment gets its actual cost, and the costs are locked. Only a Super Admin can reopen them."}
          </p>
          <Label htmlFor="fz-note" hint={reopen ? undefined : "optional"}>{reopen ? "Why are they reopened?" : "Note"}</Label>
          <Textarea id="fz-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button className="bg-primary hover:bg-primary-hover" disabled={pending || (reopen && !note.trim())} onClick={() => start(async () => {
              const res = await finalizeShipmentCosts(shipmentId, !reopen, note);
              if (res.error) setError(res.error); else { setOpen(false); done(); }
            })}>{pending ? "Saving…" : reopen ? "Reopen" : "Mark final"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
