"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ClipboardCheck } from "lucide-react";
import { Alert, Button, Input, Label, Select, Textarea } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { qty as fmtQty } from "@/lib/format";
import { WAREHOUSE_PURPOSE } from "@/lib/status";
import { recordQc } from "./actions";

export function QcButton({ lineId, productName, toCheck, site, targets }: {
  lineId: string; productName: string; toCheck: number; site: string | null; targets: { id: string; name: string; site: string | null; purpose: string | null }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [accepted, setAccepted] = useState(String(toCheck));
  // same site first: its packing / production warehouse, then its saleable one
  const rank = (w: { site: string | null; purpose: string | null }) => (w.site === site ? 0 : 2) + (w.purpose === "production" ? 0 : 1);
  const sorted = [...targets].sort((a, b) => rank(a) - rank(b));
  const [targetId, setTargetId] = useState(sorted[0]?.id ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const acc = accepted === "" ? 0 : Number(accepted);
  const rej = Math.round((toCheck - acc) * 1000) / 1000;

  function save() {
    setError(null);
    if (!(acc >= 0) || acc > toCheck) return setError(`Passed must be between 0 and ${fmtQty(toCheck)}.`);
    if (acc > 0 && !targetId) return setError("Choose where passed units go.");
    if (rej > 0 && !note.trim()) return setError("Write why units were rejected.");
    start(async () => {
      const res = await recordQc(lineId, acc, rej, acc > 0 ? targetId : null, note);
      if (res.error) return setError(res.error);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <Button size="sm" className="bg-primary hover:bg-primary-hover" onClick={() => setOpen(true)}><ClipboardCheck className="size-4" /> Record QC</Button>
      {open && (
        <Dialog title={`QC · ${productName}`} onClose={() => setOpen(false)}>
          <p className="mb-4 text-sm text-slate-600">{fmtQty(toCheck)} units to check.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="qa">Passed</Label><Input id="qa" type="number" min={0} max={toCheck} step="any" inputMode="decimal" value={accepted} onChange={(e) => setAccepted(e.target.value)} className="tabular" autoFocus /></div>
            <div><Label>Rejected</Label><div className="tabular flex h-10 items-center rounded-lg bg-slate-50 px-3 text-sm font-semibold">{fmtQty(Math.max(rej, 0))}</div></div>
            {acc > 0 && (
              <div className="sm:col-span-2">
                <Label htmlFor="qt">Passed units go to</Label>
                <Select id="qt" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                  {sorted.map((w) => <option key={w.id} value={w.id}>{w.name}{w.site ? ` · ${w.site}` : ""}{w.purpose ? ` (${WAREHOUSE_PURPOSE[w.purpose]})` : ""}</option>)}
                </Select>
              </div>
            )}
            <div className="sm:col-span-2"><Label htmlFor="qn" hint={rej > 0 ? undefined : "optional"}>{rej > 0 ? "Why were units rejected?" : "Note"}</Label><Textarea id="qn" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          </div>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button className="bg-primary hover:bg-primary-hover" disabled={pending} onClick={save}>{pending ? "Saving…" : "Save QC"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
