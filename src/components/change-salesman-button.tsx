"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { UserRound } from "lucide-react";
import { Alert, Button, Input, Label } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { SalesmanField } from "@/components/salesman-field";
import { OFFICE, salesmanName, type SalesmanOption } from "@/lib/salesman";

// Manager / Super Admin: move an order or a payment into a salesman's target
// (or to Office). The change is logged with the reason.
export function ChangeSalesmanButton({
  kind, id, current, salesmen, note, action,
}: {
  kind: "order" | "payment";
  action: (kind: "order" | "payment", id: string, salesmanId: string | null, reason: string) => Promise<{ error?: string }>;
  id: string;
  current: string | null;
  salesmen: SalesmanOption[];
  note: string;
}) {
  const router = useRouter();
  const now = current ?? OFFICE;
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(now);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button variant="secondary" onClick={() => { setValue(now); setReason(""); setError(null); setOpen(true); }}>
        <UserRound className="size-4" /> Change salesman
      </Button>
      {open && (
        <Dialog title="Change salesman" onClose={() => setOpen(false)}>
          <div className="grid gap-3">
            <div>
              <Label htmlFor={`cs-who-${id}`} hint={`Now ${salesmanName(current, salesmen)}`}>Counts in the target of</Label>
              <SalesmanField id={`cs-who-${id}`} value={value} onChange={setValue} salesmen={salesmen} canChoose />
            </div>
            <div><Label htmlFor={`cs-reason-${id}`}>Reason</Label><Input id={`cs-reason-${id}`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. he took it at the shop, his app was not working" /></div>
          </div>
          <p className="mt-2 text-xs text-slate-500">{note} The salesman is told in his app. The change is logged with your name and reason.</p>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={pending || !reason.trim() || value === now} onClick={() => start(async () => {
              const r = await action(kind, id, value === OFFICE ? null : value, reason);
              if (r.error) return setError(r.error);
              setOpen(false); router.refresh();
            })}>{pending ? "Saving…" : "Save salesman"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
