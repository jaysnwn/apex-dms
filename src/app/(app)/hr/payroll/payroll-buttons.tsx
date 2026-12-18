"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Calculator, CheckCheck, RotateCcw, Wallet } from "lucide-react";
import { Alert, Button, Input, Label, Select } from "@/components/ui";
import { askConfirm } from "@/components/confirm";
import { payPayslip, payrollStep } from "@/lib/hr-actions";
import { inr } from "@/lib/format";

export function PayrollButtons({ month, status, hasRun, monthOver }: { month: string; status: string | null; hasRun: boolean; monthOver: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (step: "calculate" | "approve" | "reopen") => start(async () => {
    setError(null);
    const r = await payrollStep(step, month);
    if (!r.ok) return setError(r.error);
    router.refresh();
  });
  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap gap-2">
        {(!status || status === "draft") && (
          <Button variant={hasRun ? "secondary" : "primary"} disabled={pending} onClick={() => run("calculate")}>
            <Calculator className="size-4" /> {hasRun ? "Recalculate" : "Prepare payroll"}
          </Button>
        )}
        {status === "draft" && hasRun && (
          <Button disabled={pending || !monthOver} title={monthOver ? undefined : "The month is not over yet"} onClick={async () => {
            if (await askConfirm("Approve this payroll? It is worked out once more, then the month's leave, attendance and holidays are locked and each person can see his payslip.", { confirmLabel: "Approve" })) run("approve");
          }}><CheckCheck className="size-4" /> Approve</Button>
        )}
        {status === "approved" && (
          <Button variant="ghost" disabled={pending} onClick={async () => {
            if (await askConfirm("Reopen this payroll as a draft? Payslips are hidden from staff again until it is approved.", { confirmLabel: "Reopen" })) run("reopen");
          }}><RotateCcw className="size-4" /> Reopen</Button>
        )}
      </div>
      {error && <div className="max-w-md"><Alert>{error}</Alert></div>}
    </div>
  );
}

// Record one salary payment.
export function PayButton({ payslipId, name, amount, mode, today, month }: { payslipId: string; name: string; amount: number; mode: string | null; today: string; month: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<"cash" | "upi" | "bank_transfer">((mode as "cash" | "upi" | "bank_transfer") ?? "cash");
  const [ref, setRef] = useState("");
  const [on, setOn] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) return <Button size="sm" onClick={() => setOpen(true)}><Wallet className="size-4" /> Pay</Button>;
  return (
    <div className="ml-auto w-64 space-y-2 rounded-lg border border-slate-200 bg-surface p-3 text-left">
      <p className="text-sm font-medium">Pay {name} {inr(amount, { decimals: false })}</p>
      <div><Label htmlFor={`pm-${payslipId}`}>Paid by</Label>
        <Select id={`pm-${payslipId}`} value={method} onChange={(e) => setMethod(e.target.value as "cash" | "upi" | "bank_transfer")}><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option></Select>
      </div>
      {method !== "cash" && <div><Label htmlFor={`pr-${payslipId}`}>Reference (UTR)</Label><Input id={`pr-${payslipId}`} maxLength={60} value={ref} onChange={(e) => setRef(e.target.value)} /></div>}
      <div><Label htmlFor={`pd-${payslipId}`}>Paid on</Label><Input id={`pd-${payslipId}`} type="date" min={month} max={today} value={on} onChange={(e) => setOn(e.target.value)} /></div>
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2">
        <Button size="sm" disabled={pending} onClick={() => start(async () => {
          setError(null);
          const r = await payPayslip({ payslipId, method, reference: ref, date: on });
          if (!r.ok) return setError(r.error);
          setOpen(false); router.refresh();
        })}>{pending ? "Saving…" : "Mark paid"}</Button>
        <Button size="sm" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
  );
}
