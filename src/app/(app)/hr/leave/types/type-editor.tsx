"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Alert, Badge, Button, Card, Input, Label, cn } from "@/components/ui";
import { addUsualLeaveTypes, saveLeaveType } from "@/lib/hr-actions";
import { days, type LeaveType } from "@/lib/hr";

type Draft = Omit<LeaveType, "id"> & { id?: string; limited: boolean };

export function LeaveTypeEditor({ types, counts }: { types: LeaveType[]; counts: Record<string, number> }) {
  const router = useRouter();
  const [edit, setEdit] = useState<Draft | null>(null);
  const [pending, start] = useTransition();
  const next = (Math.max(0, ...types.map((t) => t.sort_order)) || 0) + 10;
  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Code</th><th className="px-3 py-2.5">Leave</th><th className="px-3 py-2.5">Paid</th><th className="px-3 py-2.5 text-right">Days a year</th><th className="px-3 py-2.5 text-right">Carry forward</th><th className="px-3 py-2.5 text-right">Used</th><th className="px-4 py-2.5" /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {types.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                No leave types yet. <Button size="sm" variant="secondary" disabled={pending} onClick={() => start(async () => { await addUsualLeaveTypes(); router.refresh(); })}>Add Paid, Sick and Unpaid leave</Button>
              </td></tr>
            )}
            {types.map((t) => (
              <tr key={t.id} className={cn(!t.is_active && "text-slate-400")}>
                <td className="px-4 py-2.5 font-mono text-xs">{t.code}</td>
                <td className="px-3 py-2.5 font-medium">{t.name} {!t.is_active && <Badge>Disabled</Badge>}</td>
                <td className="px-3 py-2.5">{t.is_paid ? <Badge tone="green">Paid</Badge> : <Badge tone="slate">Unpaid</Badge>}</td>
                <td className="tabular px-3 py-2.5 text-right">{days(t.yearly_days)}</td>
                <td className="tabular px-3 py-2.5 text-right">{Number(t.carry_forward) > 0 ? `up to ${days(t.carry_forward)}` : "—"}</td>
                <td className="tabular px-3 py-2.5 text-right">{counts[t.id] ?? 0}</td>
                <td className="px-4 py-2.5 text-right"><button className="text-sm text-accent-700 hover:underline" onClick={() => setEdit({ ...t, limited: t.yearly_days !== null })}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <div>
        {edit ? <TypeForm key={edit.id ?? "new"} initial={edit} onDone={() => setEdit(null)} /> : (
          <Card className="p-5">
            <p className="mb-3 text-sm text-slate-600">Paid leave is paid with the salary and comes off the yearly days. Unpaid leave is cut from the salary.</p>
            <Button onClick={() => setEdit({ code: "", name: "", is_paid: true, yearly_days: 6, carry_forward: 0, half_day: true, is_active: true, sort_order: next, limited: true })}><Plus className="size-4" /> Add leave type</Button>
          </Card>
        )}
      </div>
    </div>
  );
}

function TypeForm({ initial, onDone }: { initial: Draft; onDone: () => void }) {
  const router = useRouter();
  const [d, setD] = useState<Draft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const toggle = (k: "is_paid" | "limited" | "half_day" | "is_active", label: string, hint: string) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
      <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={!!d[k]} onChange={(e) => set(k, e.target.checked)} />
      <span><span className="block text-sm font-medium">{label}</span><span className="block text-xs text-slate-500">{hint}</span></span>
    </label>
  );
  return (
    <Card className="p-5">
      <h2 className="mb-4 font-semibold">{d.id ? `Edit ${initial.name}` : "New leave type"}</h2>
      <div className="space-y-3">
        <div className="grid grid-cols-[1fr_96px] gap-3">
          <div><Label htmlFor="lt-n">Name</Label><Input id="lt-n" value={d.name} maxLength={40} onChange={(e) => set("name", e.target.value)} autoFocus /></div>
          <div><Label htmlFor="lt-c">Code</Label><Input id="lt-c" value={d.code} maxLength={4} placeholder="CL" onChange={(e) => set("code", e.target.value.toUpperCase())} /></div>
        </div>
        {toggle("is_paid", "Paid", "Paid with the salary. Off = the day is cut from the salary.")}
        {toggle("limited", "Limited days a year", "Off = no limit (usual for unpaid leave).")}
        {d.limited && (
          <div className="grid grid-cols-2 gap-3">
            <div><Label htmlFor="lt-y">Days a year</Label><Input id="lt-y" type="number" min={0} step="0.5" value={d.yearly_days ?? 0} onChange={(e) => set("yearly_days", Number(e.target.value))} /></div>
            <div><Label htmlFor="lt-cf" hint="0 = none">Carry forward up to</Label><Input id="lt-cf" type="number" min={0} step="0.5" value={d.carry_forward} onChange={(e) => set("carry_forward", Number(e.target.value))} /></div>
          </div>
        )}
        {toggle("half_day", "Half day allowed", "A request can be for half a day.")}
        <div><Label htmlFor="lt-o" hint="lower comes first">Display order</Label><Input id="lt-o" type="number" min={0} value={d.sort_order} onChange={(e) => set("sort_order", Number(e.target.value))} /></div>
        {toggle("is_active", "In use", "Disabled types disappear from the forms but stay on old leave.")}
      </div>
      {error && <div className="mt-3"><Alert>{error}</Alert></div>}
      <div className="mt-4 flex gap-2">
        <Button disabled={pending} onClick={() => start(async () => {
          setError(null);
          const r = await saveLeaveType({ id: d.id ?? null, code: d.code, name: d.name, is_paid: d.is_paid, yearly_days: d.limited ? Number(d.yearly_days ?? 0) : null,
            carry_forward: d.limited ? Number(d.carry_forward) || 0 : 0, half_day: d.half_day, is_active: d.is_active, sort_order: Number(d.sort_order) || 0 });
          if (!r.ok) return setError(r.error);
          onDone(); router.refresh();
        })}>{pending ? "Saving…" : "Save"}</Button>
        <Button variant="secondary" onClick={onDone}>Cancel</Button>
      </div>
    </Card>
  );
}
