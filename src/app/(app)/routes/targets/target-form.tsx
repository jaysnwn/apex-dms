"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, Input, Label, Select } from "@/components/ui";
import { saveTarget } from "../actions";
import { todayIST } from "@/lib/gst";

export function TargetForm({ salesmen }: { salesmen: { id: string; name: string }[] }) {
  const t = todayIST();
  const monthEnd = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const [s, setS] = useState(salesmen[0]?.id ?? "");
  const [start, setStart] = useState(t.slice(0, 8) + "01");
  const [end, setEnd] = useState(monthEnd);
  const [sales, setSales] = useState("");
  const [collection, setCollection] = useState("");
  const [dSales, setDSales] = useState("");
  const [dColl, setDColl] = useState("");
  // what the salesman's daily target is when no daily figure is typed: the target ÷ working days (Mon–Sat)
  const wd = workingDays(start, end);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [pending, go] = useTransition();
  const router = useRouter();
  return (
    <Card className="p-5">
      <h2 className="mb-4 font-semibold">Set a target</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><Label>Salesman</Label><Select value={s} onChange={(e) => setS(e.target.value)}>{salesmen.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></div>
        <div><Label>From</Label><Input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></div>
        <div><Label>To</Label><Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></div>
        <div><Label>Sales target (₹)</Label><Input type="number" min={0} value={sales} onChange={(e) => setSales(e.target.value)} /></div>
        <div><Label>Collection target (₹)</Label><Input type="number" min={0} value={collection} onChange={(e) => setCollection(e.target.value)} /></div>
        <div><Label>Daily sales (₹, optional)</Label><Input type="number" min={0} value={dSales} placeholder={wd && Number(sales) ? String(Math.round(Number(sales) / wd)) : ""} onChange={(e) => setDSales(e.target.value)} /></div>
        <div><Label>Daily collection (₹, optional)</Label><Input type="number" min={0} value={dColl} placeholder={wd && Number(collection) ? String(Math.round(Number(collection) / wd)) : ""} onChange={(e) => setDColl(e.target.value)} /></div>
        <p className="text-xs text-text-2 sm:col-span-2">Leave the daily figures empty to split the target over {wd} working days (Mon–Sat). The salesman app shows today, this week and this month.</p>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Button disabled={pending} onClick={() => go(async () => {
          const res = await saveTarget({ salesmanId: s, start, end, sales: Number(sales), collection: Number(collection), dailySales: dSales ? Number(dSales) : null, dailyCollection: dColl ? Number(dColl) : null });
          setMsg(res.error ? { error: res.error } : { ok: "Target saved." });
          if (!res.error) router.refresh();
        })}>Save target</Button>
        {msg.error && <Alert>{msg.error}</Alert>}
        {msg.ok && <Alert tone="green">{msg.ok}</Alert>}
      </div>
    </Card>
  );
}

function workingDays(from: string, to: string) {
  if (!from || !to || from > to) return 0;
  let n = 0;
  for (let d = new Date(from + "T00:00:00Z"); d <= new Date(to + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() !== 0) n++;
  return n;
}
