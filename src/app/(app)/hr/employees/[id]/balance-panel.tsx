"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Alert, Button, Input, Label, Select } from "@/components/ui";
import { addLeaveAdjustment } from "@/lib/hr-actions";
import { fyLabel, type LeaveBalance } from "@/lib/hr";

// Opening balance, or days given / taken back by hand, for one financial year.
export function AdjustLeave({ employeeId, fy, balances }: { employeeId: string; fy: string; balances: LeaveBalance[] }) {
  const router = useRouter();
  const limited = balances.filter((b) => b.yearly_days !== null);
  const [open, setOpen] = useState(false);
  const [typeId, setTypeId] = useState(limited[0]?.leave_type_id ?? "");
  const [n, setN] = useState("");
  const [reason, setReason] = useState("Opening balance");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!limited.length) return null;
  if (!open) return <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><Plus className="size-4" /> Opening balance / adjust</Button>;
  return (
    <div className="mt-3 space-y-3 rounded-lg border border-slate-200 p-4">
      <p className="text-xs text-text-2">For {fyLabel(fy)}. Enter extra days as a plus number, days taken back as a minus number (for example −2).</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div><Label htmlFor="adj-t">Leave</Label><Select id="adj-t" value={typeId} onChange={(e) => setTypeId(e.target.value)}>{limited.map((b) => <option key={b.leave_type_id} value={b.leave_type_id}>{b.name}</option>)}</Select></div>
        <div><Label htmlFor="adj-n">Days</Label><Input id="adj-n" type="number" step="0.5" value={n} onChange={(e) => setN(e.target.value)} /></div>
        <div><Label htmlFor="adj-r">Reason</Label><Input id="adj-r" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2">
        <Button size="sm" disabled={pending} onClick={() => start(async () => {
          setError(null);
          const r = await addLeaveAdjustment({ employeeId, typeId, fy, days: Number(n), reason });
          if (!r.ok) return setError(r.error);
          setOpen(false); setN(""); router.refresh();
        })}>{pending ? "Saving…" : "Save"}</Button>
        <Button size="sm" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
  );
}
