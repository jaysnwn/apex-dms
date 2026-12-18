"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, Input, Label, Select } from "@/components/ui";
import { giveAdvance } from "@/lib/hr-actions";

export function AdvanceForm({ employees, today, preselect }: { employees: { id: string; name: string }[]; today: string; preselect?: string }) {
  const router = useRouter();
  const [emp, setEmp] = useState(employees.some((e) => e.id === preselect) ? preselect! : employees[0]?.id ?? "");
  const [on, setOn] = useState(today);
  const [amount, setAmount] = useState("");
  const [monthly, setMonthly] = useState("");
  const [method, setMethod] = useState<"cash" | "upi" | "bank_transfer">("cash");
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [pending, start] = useTransition();
  const months = Number(amount) > 0 && Number(monthly) > 0 ? Math.ceil(Number(amount) / Number(monthly)) : 0;
  return (
    <Card className="space-y-3 self-start p-5">
      <h2 className="font-semibold">Give an advance</h2>
      <div><Label htmlFor="ad-e">Employee</Label><Select id="ad-e" value={emp} onChange={(e) => setEmp(e.target.value)}>{employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="ad-a">Amount (₹)</Label><Input id="ad-a" type="number" min={1} step="1" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        <div><Label htmlFor="ad-m">Recover a month (₹)</Label><Input id="ad-m" type="number" min={1} step="1" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></div>
      </div>
      {months > 0 && <p className="text-xs text-text-2">Cleared in about {months} month{months === 1 ? "" : "s"}.</p>}
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="ad-d">Given on</Label><Input id="ad-d" type="date" max={today} value={on} onChange={(e) => setOn(e.target.value)} /></div>
        <div><Label htmlFor="ad-p">Paid by</Label><Select id="ad-p" value={method} onChange={(e) => setMethod(e.target.value as "cash" | "upi" | "bank_transfer")}><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option></Select></div>
      </div>
      {method !== "cash" && <div><Label htmlFor="ad-r">Reference (UTR)</Label><Input id="ad-r" maxLength={60} value={ref} onChange={(e) => setRef(e.target.value)} /></div>}
      <div><Label htmlFor="ad-n" hint="optional">Note</Label><Input id="ad-n" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert tone="green">Advance saved. It will be recovered from the next payslips.</Alert>}
      <Button disabled={pending || !emp} onClick={() => start(async () => {
        setError(null); setOk(false);
        const r = await giveAdvance({ employeeId: emp, date: on, amount: Number(amount), monthly: Number(monthly), method, reference: ref, note });
        if (!r.ok) return setError(r.error);
        setOk(true); setAmount(""); setMonthly(""); setRef(""); setNote(""); router.refresh();
      })}>{pending ? "Saving…" : "Save advance"}</Button>
    </Card>
  );
}
