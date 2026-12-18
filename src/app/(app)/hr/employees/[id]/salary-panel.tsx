"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Alert, Button, Card, Input, Label, Select } from "@/components/ui";
import { askConfirm } from "@/components/confirm";
import { addSalary, deleteSalary } from "@/lib/hr-actions";
import { inr } from "@/lib/format";
import { monthLabel } from "@/lib/incentive";

type Salary = { id: string; effective_from: string; pay_type: string; amount: number; note: string | null };

// Salary history: each entry applies from its month until the next one.
export function SalaryPanel({ employeeId, salaries, joinMonth }: { employeeId: string; salaries: Salary[]; joinMonth: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(salaries.length === 0);
  const [m, setM] = useState(salaries.length ? "" : joinMonth);
  const [type, setType] = useState<"monthly" | "daily">((salaries[0]?.pay_type as "monthly" | "daily") ?? "monthly");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const current = salaries[0];
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-semibold">Salary</h2>
        {!open && <Button size="sm" variant="secondary" onClick={() => setOpen(true)}><Plus className="size-4" /> Change salary</Button>}
      </div>
      {current ? (
        <p className="tabular text-2xl font-bold">{inr(current.amount, { decimals: false })}<span className="ml-1 text-sm font-normal text-text-2">{current.pay_type === "daily" ? "a day (daily wage)" : "a month"}</span></p>
      ) : <Alert tone="amber">No salary yet; payroll leaves this employee out until one is entered.</Alert>}
      {open && (
        <div className="mt-4 space-y-3 rounded-lg border border-slate-200 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="sal-m">From month</Label><Input id="sal-m" type="month" value={m} onChange={(e) => setM(e.target.value)} /></div>
            <div><Label htmlFor="sal-t">Paid as</Label>
              <Select id="sal-t" value={type} onChange={(e) => setType(e.target.value as "monthly" | "daily")}><option value="monthly">Monthly salary</option><option value="daily">Daily wage</option></Select>
            </div>
            <div><Label htmlFor="sal-a">{type === "daily" ? "Wage a day (₹)" : "Salary a month (₹)"}</Label><Input id="sal-a" type="number" min={1} step="1" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
            <div><Label htmlFor="sal-n" hint="optional">Note</Label><Input id="sal-n" maxLength={200} placeholder="Yearly raise …" value={note} onChange={(e) => setNote(e.target.value)} /></div>
          </div>
          <p className="text-xs text-text-2">{type === "daily" ? "Paid for days worked, paid leave and holidays; weekly offs are not paid." : "Paid for the whole month; unpaid leave and absences are cut at salary ÷ days in the month."}</p>
          {error && <Alert>{error}</Alert>}
          <div className="flex gap-2">
            <Button disabled={pending} onClick={() => start(async () => {
              setError(null);
              const r = await addSalary({ employeeId, month: m, payType: type, amount: Number(amount), note });
              if (!r.ok) return setError(r.error);
              setOpen(false); setAmount(""); setNote(""); router.refresh();
            })}>{pending ? "Saving…" : "Save salary"}</Button>
            {salaries.length > 0 && <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>}
          </div>
        </div>
      )}
      {salaries.length > 0 && (
        <ul className="mt-4 divide-y divide-slate-100 text-sm">
          {salaries.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 py-2">
              <span>From {monthLabel(s.effective_from)}{s.note && <span className="block text-xs text-text-2">{s.note}</span>}</span>
              <span className="flex items-center gap-2">
                <span className="tabular font-medium">{inr(s.amount, { decimals: false })} {s.pay_type === "daily" ? "/ day" : "/ month"}</span>
                <button className="grid size-8 place-items-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove this salary"
                  onClick={async () => {
                    if (!(await askConfirm(`Remove the salary from ${monthLabel(s.effective_from)}?`, { confirmLabel: "Remove", danger: true }))) return;
                    const r = await deleteSalary(s.id);
                    if (!r.ok) setError(r.error); else router.refresh();
                  }}><Trash2 className="size-4" /></button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
