"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Input, Label, Select, Textarea } from "@/components/ui";
import { applyLeave } from "@/lib/hr-actions";
import { days as fmtDays, type LeaveBalance } from "@/lib/hr";

type Opt = { id: string; name: string };

// Apply for leave: for oneself (employees empty) or, in the office, for anyone.
// The database counts the working days, checks the balance and says what is wrong.
export function LeaveForm({ types, balances, employees, today, onDone, office }: {
  types: (Opt & { half_day: boolean; is_paid: boolean })[]; balances?: LeaveBalance[]; employees?: Opt[]; today: string; onDone?: string; office?: boolean;
}) {
  const router = useRouter();
  const [emp, setEmp] = useState(employees?.[0]?.id ?? "");
  const [typeId, setTypeId] = useState(types[0]?.id ?? "");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [half, setHalf] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const type = types.find((t) => t.id === typeId);
  const bal = balances?.find((b) => b.leave_type_id === typeId);
  const oneDay = from === to;
  return (
    <div className="space-y-4">
      {employees && (
        <div><Label htmlFor="lv-e">Employee</Label>
          <Select id="lv-e" value={emp} onChange={(e) => setEmp(e.target.value)}>{employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
        </div>
      )}
      <div>
        <Label htmlFor="lv-t">Type of leave</Label>
        <Select id="lv-t" value={typeId} onChange={(e) => setTypeId(e.target.value)}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}{t.is_paid ? "" : " (unpaid)"}</option>)}</Select>
        {bal && <p className="mt-1 text-xs text-text-2">{bal.available === null ? "No limit." : `${fmtDays(bal.available)} day(s) available this year.`}</p>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="lv-f">From</Label><Input id="lv-f" type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); }} /></div>
        <div><Label htmlFor="lv-to">To</Label><Input id="lv-to" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      {oneDay && type?.half_day && (
        <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-slate-200 p-3 text-sm hover:bg-slate-50">
          <input type="checkbox" className="size-4 accent-primary" checked={half} onChange={(e) => setHalf(e.target.checked)} /> Half day only
        </label>
      )}
      <div><Label htmlFor="lv-r" hint="optional">Reason</Label><Textarea id="lv-r" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      <p className="text-xs text-text-2">Weekly offs and holidays inside the dates are not counted as leave.{office ? " Leave you enter for someone else is approved at once." : ""}</p>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert tone="green">{ok}</Alert>}
      <Button disabled={pending || !typeId || (employees && !emp)} onClick={() => start(async () => {
        setError(null); setOk(null);
        const r = await applyLeave({ employeeId: employees ? emp : null, typeId, from, to, half: oneDay && half, reason });
        if (!r.ok) return setError(r.error);
        setOk(office ? "Leave saved." : "Sent for approval. You will get a notification.");
        setReason(""); setHalf(false);
        if (onDone) router.push(onDone); else router.refresh();
      })}>{pending ? "Saving…" : office ? "Save leave" : "Apply for leave"}</Button>
    </div>
  );
}
