"use client";

import { useState, useTransition } from "react";
import { Alert, Button } from "@/components/ui";
import { askConfirm } from "@/components/confirm";
import { qty as fmtQty } from "@/lib/format";
import { creditReplacement, giveReplacement } from "../actions";

// What is still to be given on a replacement: hand it over once there is stock, or
// give a credit note for it instead.
export function ReplacementActions({ id, waiting }: { id: string; waiting: { lineId: string; name: string; qty: number; available: number }[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const canGive = waiting.some((w) => w.available > 0);

  const give = () => start(async () => {
    setError(null);
    const res = await giveReplacement(id);
    if (res.error) setError(res.error);
  });
  const credit = async (w: (typeof waiting)[number]) => {
    if (!(await askConfirm(`Give a credit note for ${fmtQty(w.qty)} ${w.name} instead of a new one?`, { confirmLabel: "Give credit note" }))) return;
    start(async () => {
      setError(null);
      const res = await creditReplacement(id, w.lineId);
      if (res.error) setError(res.error);
    });
  };

  return (
    <div className="space-y-3 border-t border-slate-100 bg-slate-50 p-5">
      <div className="font-medium">Still to give</div>
      <ul className="space-y-2 text-sm">
        {waiting.map((w) => (
          <li key={w.lineId} className="flex flex-wrap items-center justify-between gap-2">
            <span><span className="tabular font-semibold">{fmtQty(w.qty)}</span> {w.name} <span className={w.available > 0 ? "text-emerald-700" : "text-slate-500"}>· {w.available > 0 ? `${fmtQty(w.available)} in stock` : "out of stock"}</span></span>
            <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={() => credit(w)}>Give credit instead</Button>
          </li>
        ))}
      </ul>
      {error && <Alert>{error}</Alert>}
      <Button type="button" disabled={pending || !canGive} onClick={give}>{pending ? "Saving…" : canGive ? "Give replacement now" : "Waiting for stock"}</Button>
    </div>
  );
}
