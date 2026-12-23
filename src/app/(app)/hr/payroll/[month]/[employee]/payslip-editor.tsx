"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Alert, Button, Input, Label, Select } from "@/components/ui";
import { deletePayslipLine, savePayslipLine } from "@/lib/hr-actions";
import { inr } from "@/lib/format";
import type { PayslipLine } from "../../../payslip-view";

// Draft payslip: add a bonus / overtime / tax line, change an advance recovery.
export function PayslipEditor({ payslipId, lines }: { payslipId: string; lines: PayslipLine[] }) {
  const router = useRouter();
  const [kind, setKind] = useState<"earning" | "deduction">("earning");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok?: boolean; error?: string }>, after?: () => void) => start(async () => {
    setError(null);
    const r = await fn();
    if (!r.ok) return setError(r.error ?? "Something went wrong");
    after?.(); router.refresh();
  });
  const editable = lines.filter((l) => l.source !== "incentive" && l.source !== "commission");
  return (
    <div className="space-y-4">
      <h3 className="font-semibold">Change this payslip</h3>
      {editable.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
          {editable.map((l) => <LineRow key={l.id} line={l} payslipId={payslipId} pending={pending} run={run} />)}
        </ul>
      )}
      <div className="grid gap-3 sm:grid-cols-[140px_1fr_140px_auto] sm:items-end">
        <div><Label htmlFor="ln-k">Add</Label><Select id="ln-k" value={kind} onChange={(e) => setKind(e.target.value as "earning" | "deduction")}><option value="earning">Earning</option><option value="deduction">Deduction</option></Select></div>
        <div><Label htmlFor="ln-l">Name</Label><Input id="ln-l" maxLength={60} placeholder={kind === "earning" ? "Bonus, Overtime, Travel …" : "Professional tax, Fine …"} value={label} onChange={(e) => setLabel(e.target.value)} /></div>
        <div><Label htmlFor="ln-a">Amount (₹)</Label><Input id="ln-a" type="number" min={0} step="1" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        <Button disabled={pending || !label.trim() || !amount} onClick={() => run(() => savePayslipLine({ payslipId, lineId: null, kind, label, amount: Number(amount) }), () => { setLabel(""); setAmount(""); })}><Plus className="size-4" /> Add</Button>
      </div>
      {error && <Alert>{error}</Alert>}
      <p className="text-xs text-text-2">Lines added here stay when the payroll is recalculated. The incentive comes from Routes → Incentives; the collection incentive from the money collected (add a line to adjust it).</p>
    </div>
  );
}

function LineRow({ line, payslipId, pending, run }: { line: PayslipLine; payslipId: string; pending: boolean; run: (fn: () => Promise<{ ok?: boolean; error?: string }>, after?: () => void) => void }) {
  const [v, setV] = useState(String(line.amount));
  const changed = Number(v) !== Number(line.amount);
  return (
    <li className="flex flex-wrap items-center gap-2 px-3 py-2">
      <span className="flex-1">{line.label}<span className="ml-2 text-xs text-text-2">{line.kind === "earning" ? "earning" : "deduction"}{line.source === "advance" ? (line.edited ? " · amount set by hand" : " · advance recovery") : ""}</span></span>
      <Input aria-label={`Amount for ${line.label}`} className="h-8 w-28" type="number" min={0} step="1" value={v} onChange={(e) => setV(e.target.value)} />
      {changed && <Button size="sm" disabled={pending} onClick={() => run(() => savePayslipLine({ payslipId, lineId: line.id, kind: null, label: line.label, amount: Number(v) }))}>Save</Button>}
      {line.source === "manual"
        ? <button className="grid size-8 place-items-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${line.label}`} disabled={pending} onClick={() => run(() => deletePayslipLine(line.id))}><Trash2 className="size-4" /></button>
        : <span className="w-8 text-center text-xs text-text-3" title={`${inr(line.amount)} now`}>·</span>}
    </li>
  );
}
