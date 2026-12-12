"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Ban, Check, Factory, Lock, RotateCcw, Send, Ship, Undo2 } from "lucide-react";
import { Alert, Button, Label, Textarea } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { cancelSupplyOrder, closeSupplyOrder, moveSupplyOrder } from "./actions";

// One button that moves the order a step, with an optional or required note.
export function MoveButton({ orderId, action, label, primary, note }: {
  orderId: string;
  action: "submit" | "approve" | "reject" | "ordered" | "in_production" | "ready" | "reopen";
  label: string;
  primary?: boolean;
  note?: "required" | "optional";
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const Icon = { submit: Send, approve: Check, reject: Undo2, ordered: Send, in_production: Factory, ready: Ship, reopen: RotateCcw }[action];

  function go() {
    setError(null);
    start(async () => {
      const res = await moveSupplyOrder(orderId, action, text || undefined);
      if (res.error) return setError(res.error);
      setOpen(false);
      router.replace(pathname);
      router.refresh();
    });
  }

  if (!note) {
    return (
      <div className="flex flex-col items-end gap-2">
        <Button className={primary ? "bg-primary hover:bg-primary-hover" : undefined} variant={primary ? undefined : "secondary"} disabled={pending} onClick={go}>
          <Icon className="size-4" /> {pending ? "Saving…" : label}
        </Button>
        {error && <Alert>{error}</Alert>}
      </div>
    );
  }
  return (
    <>
      <Button className={primary ? "bg-primary hover:bg-primary-hover" : undefined} variant={primary ? undefined : "secondary"} onClick={() => setOpen(true)}>
        <Icon className="size-4" /> {label}
      </Button>
      {open && (
        <Dialog title={label} onClose={() => setOpen(false)}>
          <Label htmlFor="mv-note" hint={note === "optional" ? "optional" : undefined}>{action === "reject" ? "Why is it sent back?" : action === "reopen" ? "Why is it reopened?" : "Note"}</Label>
          <Textarea id="mv-note" rows={2} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button className="bg-primary hover:bg-primary-hover" disabled={pending || (note === "required" && !text.trim())} onClick={go}>{pending ? "Saving…" : label}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function CancelOrderButton({ orderId }: { orderId: string }) {
  return <ReasonButton orderId={orderId} kind="cancel" />;
}

export function CloseOrderButton({ orderId }: { orderId: string }) {
  return <ReasonButton orderId={orderId} kind="close" />;
}

function ReasonButton({ orderId, kind }: { orderId: string; kind: "cancel" | "close" }) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const cancel = kind === "cancel";
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>{cancel ? <Ban className="size-4" /> : <Lock className="size-4" />} {cancel ? "Cancel" : "Close order"}</Button>
      {open && (
        <Dialog title={cancel ? "Cancel purchase order" : "Close purchase order"} onClose={() => setOpen(false)}>
          {!cancel && <p className="mb-3 text-sm text-slate-600">Whatever has not arrived is marked short, and no more goods can be received against this order.</p>}
          <Label htmlFor="rs">{cancel ? "Reason" : "Why is it closed?"}</Label>
          <Textarea id="rs" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Keep</Button>
            <Button variant={cancel ? "danger" : undefined} className={cancel ? undefined : "bg-primary hover:bg-primary-hover"} disabled={pending || !reason.trim()} onClick={() => start(async () => {
              const res = cancel ? await cancelSupplyOrder(orderId, reason) : await closeSupplyOrder(orderId, reason);
              if (res.error) setError(res.error); else { setOpen(false); router.replace(pathname); router.refresh(); }
            })}>{pending ? "Saving…" : cancel ? "Cancel order" : "Close order"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

