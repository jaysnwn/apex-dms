"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button, Input, Textarea } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { adminCheckOut, adminStartDay, decideFieldStart, reopenDay } from "@/lib/office-actions";

type Kind = "refuse" | "start" | "out" | "reopen";

// What an admin can do with one person's day (0073).
export function DayActions({ id, userId, name, status, isToday, checkinAt }: {
  id: string | null; userId: string; name: string; status: string; isToday: boolean; checkinAt: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<Kind | null>(null);
  const [text, setText] = useState("");
  const [at, setAt] = useState(() => localNow());
  const [pending, start] = useTransition();

  function run(fn: () => Promise<{ ok?: boolean; error?: string }>, okText: string) {
    start(async () => {
      const r = await fn();
      if (r.error) { toast.error(r.error); return; }
      toast.success(okText);
      setOpen(null); setText("");
      router.refresh();
    });
  }

  const buttons: React.ReactNode[] = [];
  if (status === "pending" && id) {
    buttons.push(<Button key="a" size="sm" disabled={pending} onClick={() => run(() => decideFieldStart(id, true, ""), `${name}'s day has started`)}>Approve</Button>);
    buttons.push(<Button key="r" size="sm" variant="secondary" disabled={pending} onClick={() => setOpen("refuse")}>Refuse</Button>);
  }
  if ((status === "none" || status === "refused") && isToday) buttons.push(<Button key="s" size="sm" variant="secondary" onClick={() => setOpen("start")}>Start his day</Button>);
  if (status === "in" && id) buttons.push(<Button key="o" size="sm" variant="secondary" onClick={() => setOpen("out")}>Check out</Button>);
  if (status === "out" && isToday && id) buttons.push(<Button key="p" size="sm" variant="ghost" onClick={() => setOpen("reopen")}>Reopen</Button>);
  if (!buttons.length) return null;

  const title = { refuse: `Refuse ${name}'s field start`, start: `Start ${name}'s day`, out: `Check ${name} out`, reopen: `Reopen ${name}'s day` }[open ?? "start"];
  return (
    <>
      <span className="inline-flex flex-wrap justify-end gap-1.5">{buttons}</span>
      {open && (
        <Dialog title={title} onClose={() => setOpen(null)}>
          <div className="space-y-3">
            {open === "out" && (
              <div>
                <label htmlFor="out-at" className="mb-1.5 block text-[13px] font-medium text-text">Check-out time</label>
                <Input id="out-at" type="datetime-local" value={at} min={checkinAt ? localOf(checkinAt) : undefined} max={localNow()} onChange={(e) => setAt(e.target.value)} />
              </div>
            )}
            <div>
              <label htmlFor="act-why" className="mb-1.5 block text-[13px] font-medium text-text">{open === "refuse" ? "Note for him (optional)" : "Why"}</label>
              <Textarea id="act-why" rows={2} value={text} onChange={(e) => setText(e.target.value)} maxLength={300}
                placeholder={open === "out" ? "e.g. Forgot to check out, left at 7 pm" : open === "start" ? "e.g. Phone camera not working today" : open === "reopen" ? "e.g. One more collection on the way" : ""} />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setOpen(null)} disabled={pending}>Cancel</Button>
              <Button disabled={pending || (open !== "refuse" && text.trim().length < 3)} onClick={() => {
                if (open === "refuse" && id) run(() => decideFieldStart(id, false, text), "Refused; he has been told");
                if (open === "start") run(() => adminStartDay(userId, text), `${name}'s day has started`);
                if (open === "out" && id) run(() => adminCheckOut(id, new Date(at).toISOString(), text), `${name} checked out`);
                if (open === "reopen" && id) run(() => reopenDay(id, text), `${name}'s day is open again`);
              }}>{pending ? "Saving…" : "Save"}</Button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

function localOf(iso: string) {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function localNow() { return localOf(new Date().toISOString()); }
