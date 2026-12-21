"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PackageCheck } from "lucide-react";
import { Alert, Button, Card, Input, Label, Select, Textarea, cn } from "@/components/ui";
import { todayIST } from "@/lib/gst";
import { qty as fmtQty } from "@/lib/format";
import { receiveSupplyOrder } from "./actions";

type Line = { id: string; name: string; sku: string; unit: string; open: number; ordered: number; design?: { no: number; itemId: string } | null };
export type ReceiveShipment = { id: string; no: string; ref: string | null; open: Record<string, number> };
type Entry = { received: string; damaged: string; short: string };

export function ReceiveForm({ orderId, poNo, supplierName, defaultWarehouseId, warehouses, lines: orderLines, shipments = [], defaultShipmentId = null, base = "/supply/orders" }: {
  orderId: string; poNo: string; supplierName: string; defaultWarehouseId: string | null; base?: string;
  warehouses: { id: string; name: string; site: string | null }[]; lines: Line[];
  shipments?: ReceiveShipment[]; defaultShipmentId?: string | null;
}) {
  const router = useRouter();
  const [warehouseId, setWarehouseId] = useState(defaultWarehouseId && warehouses.some((w) => w.id === defaultWarehouseId) ? defaultWarehouseId : warehouses[0]?.id ?? "");
  const [receivedOn, setReceivedOn] = useState(todayIST());
  const [vehicle, setVehicle] = useState("");
  const [transporter, setTransporter] = useState("");
  const [notes, setNotes] = useState("");
  const [shipmentId, setShipmentId] = useState(defaultShipmentId ?? "");
  const ship = shipments.find((x) => x.id === shipmentId) ?? null;
  // With a shipment, only its lines can be received, up to what it still brings.
  const lines = ship ? orderLines.map((l) => ({ ...l, open: Math.min(l.open, ship.open[l.id] ?? 0) })) : orderLines;
  const [entries, setEntries] = useState<Record<string, Entry>>(() => Object.fromEntries(orderLines.map((l) => [l.id, { received: "", damaged: "", short: "" }])));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const n = (v: string) => (v === "" ? 0 : Number(v));
  const set = (id: string, patch: Partial<Entry>) => setEntries((e) => ({ ...e, [id]: { ...e[id], ...patch } }));

  function save() {
    setError(null);
    if (!warehouseId) return setError("Choose where the goods are received.");
    for (const l of lines) {
      const e = entries[l.id];
      if (n(e.damaged) > n(e.received)) return setError(`${l.name}: damaged cannot be more than received.`);
      if (n(e.received) + n(e.short) > l.open) return setError(`${l.name}: only ${fmtQty(l.open)} still to come${ship ? " on this shipment" : ""}.`);
    }
    const payload = lines.map((l) => ({ order_line_id: l.id, received: n(entries[l.id].received), damaged: n(entries[l.id].damaged), short: n(entries[l.id].short) }))
      .filter((x) => x.received > 0 || x.short > 0);
    if (!payload.length) return setError("Enter what arrived (or what the supplier will not send).");
    start(async () => {
      const res = await receiveSupplyOrder({ orderId, warehouseId, receivedOn, vehicle, transporter, notes, lines: payload, shipmentId: ship?.id ?? null });
      if (res.error) return setError(res.error);
      router.push(`${base}/${orderId}?received=1`);
    });
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <Card className="overflow-x-auto">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="font-semibold">Receive <span className="font-mono">{poNo}</span> from {supplierName}</h2>
          <p className="text-sm text-slate-500">Count every unit that arrived, damaged ones included. Damaged units go straight to Rejected; the rest wait in QC hold until checked.</p>
        </div>
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Product</th><th className="px-3 py-2.5 text-right">Still to come</th><th className="px-3 py-2.5">Arrived</th><th className="px-3 py-2.5">Of which damaged</th><th className="px-4 py-2.5">Will not come</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lines.map((l) => {
              const e = entries[l.id];
              const over = n(e.received) + n(e.short) > l.open;
              return (
                <tr key={l.id} className={cn(l.open <= 0 && "opacity-50")}>
                  <td className="px-4 py-2.5"><div className="font-medium">{l.name}</div><div className="font-mono text-xs text-slate-500">{l.sku} · ordered {fmtQty(l.ordered)}</div>{l.design && <a href={`/packaging/items/${l.design.itemId}`} target="_blank" rel="noreferrer" className="text-xs font-medium text-fuchsia-700 hover:underline">Check the print against design v{l.design.no}</a>}</td>
                  <td className="tabular px-3 py-2.5 text-right">{fmtQty(l.open)} {l.unit}</td>
                  <td className="px-3 py-2.5"><Input aria-label={`${l.name} arrived`} type="number" min={0} step="any" inputMode="decimal" disabled={l.open <= 0} value={e.received} onChange={(ev) => set(l.id, { received: ev.target.value })} className={cn("tabular h-9 w-24", over && "border-red-400")} /></td>
                  <td className="px-3 py-2.5"><Input aria-label={`${l.name} damaged`} type="number" min={0} step="any" inputMode="decimal" disabled={l.open <= 0} value={e.damaged} onChange={(ev) => set(l.id, { damaged: ev.target.value })} className="tabular h-9 w-24" /></td>
                  <td className="px-4 py-2.5"><Input aria-label={`${l.name} will not come`} type="number" min={0} step="any" inputMode="decimal" disabled={l.open <= 0} value={e.short} onChange={(ev) => set(l.id, { short: ev.target.value })} className={cn("tabular h-9 w-24", over && "border-red-400")} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="flex justify-end border-t border-slate-100 px-4 py-2">
          <button type="button" className="text-xs font-semibold text-fuchsia-700 hover:underline" onClick={() => setEntries(Object.fromEntries(lines.map((l) => [l.id, { received: l.open > 0 ? String(l.open) : "", damaged: "", short: "" }])))}>
            Everything still to come arrived
          </button>
        </div>
      </Card>

      <Card className="space-y-4 p-5 xl:sticky xl:top-6 xl:self-start">
        {shipments.length > 0 && (
          <div>
            <Label htmlFor="rs">Came on shipment</Label>
            <Select id="rs" value={shipmentId} onChange={(e) => { setShipmentId(e.target.value); setEntries(Object.fromEntries(orderLines.map((l) => [l.id, { received: "", damaged: "", short: "" }]))); }}>
              {shipments.map((x) => <option key={x.id} value={x.id}>{x.no}{x.ref ? ` · ${x.ref}` : ""}</option>)}
              <option value="">Not on a shipment</option>
            </Select>
            <p className="mt-1 text-xs text-slate-500">{ship ? "Batches get this shipment's landed cost (freight, duty and the rest)." : "Batches get the goods cost only."}</p>
          </div>
        )}
        <div>
          <Label htmlFor="rw">Received into</Label>
          <Select id="rw" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}{w.site ? ` · ${w.site}` : ""}</option>)}
          </Select>
        </div>
        <div><Label htmlFor="ro">Received on</Label><Input id="ro" type="date" value={receivedOn} max={todayIST()} onChange={(e) => setReceivedOn(e.target.value)} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><Label htmlFor="rt" hint="optional">Transporter</Label><Input id="rt" value={transporter} onChange={(e) => setTransporter(e.target.value)} /></div>
          <div><Label htmlFor="rv" hint="optional">Vehicle no.</Label><Input id="rv" value={vehicle} onChange={(e) => setVehicle(e.target.value.toUpperCase())} /></div>
        </div>
        <div><Label htmlFor="rn" hint="optional">Notes</Label><Textarea id="rn" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        {error && <Alert>{error}</Alert>}
        <Button className="h-11 w-full bg-primary hover:bg-primary-hover" disabled={pending} onClick={save}><PackageCheck className="size-4" /> {pending ? "Saving…" : "Save goods receipt"}</Button>
        <p className="text-center text-xs text-slate-400">Each product received becomes a batch with its own cost.</p>
      </Card>
    </div>
  );
}
