"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays } from "lucide-react";
import { Alert, Button, Input, Label } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { addDays, financialYear, todayIST } from "@/lib/gst";
import { date as fmtDate } from "@/lib/format";

// Manager / Super Admin: move a document's date. The new date stays in the same
// financial year (it is part of the document number) and is never in the future.
export function ChangeDateButton({
  id, current, title, note, action, dueDays,
}: {
  id: string;
  current: string;
  title: string;
  note: string;
  action: (id: string, date: string, reason: string) => Promise<{ error?: string }>;
  dueDays?: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(current);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const fy = financialYear(current);
  const today = todayIST();
  const max = fy.end < today ? fy.end : today;
  const outside = !!value && (value < fy.start || value > max);
  return (
    <>
      <Button variant="secondary" onClick={() => { setValue(current); setReason(""); setError(null); setOpen(true); }}>
        <CalendarDays className="size-4" /> Change date
      </Button>
      {open && (
        <Dialog title={title} onClose={() => setOpen(false)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor={`cd-date-${id}`} hint={`Now ${fmtDate(current)}`}>New date</Label>
              <Input id={`cd-date-${id}`} type="date" min={fy.start} max={max} value={value} onChange={(e) => setValue(e.target.value)} />
            </div>
            {dueDays !== undefined && value && (
              <div><Label>New due date</Label><div className="flex h-10 items-center font-semibold">{fmtDate(addDays(value, dueDays))}</div></div>
            )}
            <div className="sm:col-span-2"><Label htmlFor={`cd-reason-${id}`}>Reason</Label><Input id={`cd-reason-${id}`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. entered a day late" /></div>
          </div>
          <p className="mt-2 text-xs text-slate-500">{note} The date stays within financial year {fy.label}. The change is logged with your name and reason.</p>
          {outside && <div className="mt-3"><Alert tone="amber">Choose a date from {fmtDate(fy.start)} to {fmtDate(max)}.</Alert></div>}
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={pending || !reason.trim() || !value || value === current || outside} onClick={() => start(async () => {
              const r = await action(id, value, reason);
              if (r.error) return setError(r.error);
              setOpen(false); router.refresh();
            })}>{pending ? "Saving…" : "Save date"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

