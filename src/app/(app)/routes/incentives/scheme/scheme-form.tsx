"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Alert, Button, Input, Label, Textarea } from "@/components/ui";
import { inr } from "@/lib/format";
import { saveScheme } from "../actions";
import type { Tables } from "@/lib/supabase/database";

// The scheme row as the database defines it, rather than a bag of strings:
// collection_slabs is jsonb and does not fit a string/number record.
type Row = Tables<"incentive_schemes">;
const F = [
  ["sales_target", "Monthly sales target before GST (₹)"], ["sales_amount", "Incentive for sales (₹)"],
  ["billed_target", "Shops to bill in the month"], ["billed_amount", "Incentive for shops billed (₹)"],
  ["smart_target", "Smart retailers needed"], ["smart_min_purchase", "Smart: minimum purchase per month (₹, before GST)"],
  ["smart_pay_days", "Smart: pay within (days)"], ["smart_amount", "Incentive for smart retailers (₹)"],
] as const;

type Slab = { min: string; amount: string };
type Basis = "dues_pct" | "collected";

export function SchemeForm({ current, defaultMonth }: { current: Row; defaultMonth: string }) {
  const router = useRouter();
  const [month, setMonth] = useState(defaultMonth);
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(F.map(([k]) => [k, String(Number(current[k]))])));
  const [basis, setBasis] = useState<Basis>(current.collection_basis === "collected" ? "collected" : "dues_pct");
  const [slabs, setSlabs] = useState<Slab[]>(
    (Array.isArray(current.collection_slabs) ? (current.collection_slabs as { min_pct?: number; min_amount?: number; amount: number }[]) : [])
      .map((x) => ({ min: String((current.collection_basis === "collected" ? x.min_amount : x.min_pct) ?? ""), amount: String(x.amount) }))
  );
  const byAmount = basis === "collected";
  // Switching the rule: the old thresholds mean something else, so start from a usual set.
  function switchBasis(b: Basis) {
    if (b === basis) return;
    setBasis(b);
    setSlabs(b === "collected"
      ? [{ min: "100000", amount: "2000" }, { min: "150000", amount: "2500" }, { min: "200000", amount: "3000" }]
      : [{ min: "75", amount: "2000" }, { min: "85", amount: "2500" }, { min: "95", amount: "3000" }]);
  }
  const [notes, setNotes] = useState("");
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [pending, start] = useTransition();
  const max = ["sales_amount", "billed_amount", "smart_amount"].reduce((t, k) => t + (Number(v[k]) || 0), 0) + Math.max(0, ...slabs.map((x) => Number(x.amount) || 0));

  return (
    <div className="space-y-3">
      <div><Label>Starts from month</Label><Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></div>
      <div className="grid grid-cols-2 gap-3">
        {F.map(([k, label]) => (
          <div key={k}><Label>{label}</Label><Input type="number" min={0} step="any" value={v[k]} onChange={(e) => setV((x) => ({ ...x, [k]: e.target.value }))} className="tabular" /></div>
        ))}
      </div>
      <div>
        <Label hint="highest slab reached is paid, not added up">Payment collection slabs</Label>
        <div className="mb-2 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Collection counted by">
          {([["collected", "Amount collected", "₹ collected in the month"], ["dues_pct", "% of dues", "collected ÷ all dues"]] as const).map(([b, t, sub]) => (
            <label key={b} className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-200 p-2.5 text-sm hover:bg-slate-50 has-[:checked]:border-primary has-[:checked]:bg-primary-soft">
              <input type="radio" name="collection_basis" className="mt-0.5 accent-primary" checked={basis === b} onChange={() => switchBasis(b)} />
              <span><span className="block font-medium">{t}</span><span className="block text-xs text-slate-500">{sub}</span></span>
            </label>
          ))}
        </div>
        <div className="space-y-2">
          {slabs.map((sl, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="text-sm text-slate-500">{byAmount ? "From ₹" : "From"}</span>
              <Input type="number" min={0} max={byAmount ? undefined : 100} step={byAmount ? "1" : "0.01"} value={sl.min} onChange={(e) => setSlabs((x) => x.map((y, j) => (j === i ? { ...y, min: e.target.value } : y)))} className={byAmount ? "tabular w-32" : "tabular w-24"} aria-label={byAmount ? "Minimum amount collected" : "Minimum %"} />
              <span className="text-sm text-slate-500">{byAmount ? "→ ₹" : "% → ₹"}</span>
              <Input type="number" min={0} step="any" value={sl.amount} onChange={(e) => setSlabs((x) => x.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))} className="tabular w-28" aria-label="Amount" />
              <button type="button" onClick={() => setSlabs((x) => x.filter((_, j) => j !== i))} className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove slab"><Trash2 className="size-4" /></button>
            </div>
          ))}
          <button type="button" onClick={() => setSlabs((x) => [...x, { min: "", amount: "" }])} className="flex items-center gap-1 text-sm font-medium text-sky-700"><Plus className="size-4" /> Add slab</button>
          <p className="text-xs text-slate-500">
            Below the lowest slab pays ₹0.{" "}
            {byAmount
              ? "Collected = every payment counted for the salesman in the month (cash once the office has verified it)."
              : "Collection % = collected in the month ÷ everything due in the month (old overdue included)."}
          </p>
        </div>
      </div>
      <div><Label hint="optional">Note</Label><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Festive season target" /></div>
      <p className="text-sm">Maximum per month: <b className="tabular">{inr(max, { decimals: false })}</b></p>
      {msg.error && <Alert>{msg.error}</Alert>}
      {msg.ok && <Alert tone="green">{msg.ok}</Alert>}
      <Button disabled={pending} onClick={() => start(async () => {
        setMsg({});
        const n = (k: string) => Number(v[k]);
        const r = await saveScheme({
          effective_from: month, sales_target: n("sales_target"), sales_amount: n("sales_amount"), billed_target: n("billed_target"), billed_amount: n("billed_amount"),
          smart_target: n("smart_target"), smart_min_purchase: n("smart_min_purchase"), smart_pay_days: n("smart_pay_days"), smart_amount: n("smart_amount"),
          collection_basis: basis,
          collection_slabs: slabs.filter((x) => x.min !== "").map((x) => ({ min: Number(x.min), amount: Number(x.amount) || 0 })), notes,
        });
        if (r.error) setMsg({ error: r.error }); else { setMsg({ ok: "Scheme saved." }); router.refresh(); }
      })}>{pending ? "Saving…" : "Save scheme"}</Button>
    </div>
  );
}
