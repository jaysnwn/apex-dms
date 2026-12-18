"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, X } from "lucide-react";
import { Alert, Button, Input } from "@/components/ui";
import { askConfirm } from "@/components/confirm";
import { cancelLeave, decideLeave } from "@/lib/hr-actions";

// Approve / reject (with a reason) / cancel one leave request.
export function LeaveButtons({ id, status, mode }: { id: string; status: string; mode: "admin" | "self" }) {
  const router = useRouter();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok?: boolean; error?: string }>) => start(async () => {
    setError(null);
    const r = await fn();
    if (!r.ok) return setError(r.error ?? "Something went wrong");
    setRejecting(false); router.refresh();
  });

  if (mode === "self") {
    if (status !== "pending") return null;
    return (
      <div className="flex flex-col items-end gap-1">
        <Button size="sm" variant="ghost" disabled={pending} onClick={async () => {
          if (await askConfirm("Withdraw this leave request?", { confirmLabel: "Withdraw" })) run(() => cancelLeave(id));
        }}>Withdraw</Button>
        {error && <Alert>{error}</Alert>}
      </div>
    );
  }
  if (status !== "pending" && status !== "approved") return null;
  return (
    <div className="flex min-w-40 flex-col items-end gap-2">
      {status === "pending" && !rejecting && (
        <div className="flex gap-2">
          <Button size="sm" disabled={pending} onClick={() => run(() => decideLeave(id, true))}><Check className="size-4" /> Approve</Button>
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => setRejecting(true)}><X className="size-4" /> Reject</Button>
        </div>
      )}
      {rejecting && (
        <div className="flex w-64 flex-col gap-2">
          <Input autoFocus placeholder="Why not? (the employee sees this)" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="danger" disabled={pending} onClick={() => run(() => decideLeave(id, false, note))}>Reject</Button>
            <Button size="sm" variant="secondary" onClick={() => setRejecting(false)}>Back</Button>
          </div>
        </div>
      )}
      {status === "approved" && (
        <Button size="sm" variant="ghost" disabled={pending} onClick={async () => {
          if (await askConfirm("Cancel this approved leave? The days go back to the balance.", { confirmLabel: "Cancel leave", danger: true })) run(() => cancelLeave(id, "Cancelled by the office"));
        }}>Cancel leave</Button>
      )}
      {error && <Alert>{error}</Alert>}
    </div>
  );
}
