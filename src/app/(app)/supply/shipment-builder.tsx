"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ship } from "lucide-react";
import { Alert, Button, Card, Input, Label, Select, Textarea, cn } from "@/components/ui";
import { inr, qty as fmtQty } from "@/lib/format";
import { SHIPMENT_MODE } from "@/lib/status";
import { saveShipment } from "./actions";
import type { ShipFrom } from "./data";

type Mode = "sea" | "air" | "courier" | "road";
type Entry = { qty: string; weight: string; volume: string };

type Props = {
  forwarders: { id: string; name: string; kind: string | null }[];
  lines: ShipFrom[];
  locked?: boolean; // goods already received: only weights and volumes change
  initial?: {
    shipmentId: string;
    mode: Mode;
    forwarderId: string | null;
    blNo: string;
    containerNo: string;
    originPort: string;
    destinationPort: string;
    etd: string | null;
    eta: string | null;
    boeNo: string;
    boeDate: string | null;
    notes: string;
    lines: { order_line_id: string; qty: number; weight_kg: number | null; volume_cbm: number | null }[];
  };
};

const MODES: Mode[] = ["sea", "air", "courier", "road"];
const DOC_LABEL: Record<Mode, string> = { sea: "Bill of lading (B/L)", air: "Airway bill (AWB)", courier: "Tracking number", road: "LR / consignment no." };

export function ShipmentBuilder({ forwarders, lines, locked, initial }: Props) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(initial?.mode ?? "sea");
  const [forwarderId, setForwarderId] = useState(initial?.forwarderId ?? "");
  const [blNo, setBlNo] = useState(initial?.blNo ?? "");
  const [containerNo, setContainerNo] = useState(initial?.containerNo ?? "");
  const [originPort, setOriginPort] = useState(initial?.originPort ?? "");
  const [destinationPort, setDestinationPort] = useState(initial?.destinationPort ?? "");
  const [etd, setEtd] = useState(initial?.etd ?? "");
  const [eta, setEta] = useState(initial?.eta ?? "");
  const [boeNo, setBoeNo] = useState(initial?.boeNo ?? "");
  const [boeDate, setBoeDate] = useState(initial?.boeDate ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [entries, setEntries] = useState<Record<string, Entry>>(() => Object.fromEntries(lines.map((l) => {
    const i = initial?.lines.find((x) => x.order_line_id === l.orderLineId);
    return [l.orderLineId, { qty: i ? String(i.qty) : "", weight: i?.weight_kg != null ? String(i.weight_kg) : "", volume: i?.volume_cbm != null ? String(i.volume_cbm) : "" }];
  })));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // In locked mode only the lines already on the shipment are shown.
  const shown = locked ? lines.filter((l) => initial?.lines.some((x) => x.order_line_id === l.orderLineId)) : lines;
  const byPo = useMemo(() => {
    const m = new Map<string, ShipFrom[]>();
    for (const l of shown) m.set(l.poNo, [...(m.get(l.poNo) ?? []), l]);
    return [...m.entries()];
  }, [shown]);

  const n = (v: string) => (v === "" ? 0 : Number(v));
  const set = (id: string, patch: Partial<Entry>) => setEntries((e) => ({ ...e, [id]: { ...e[id], ...patch } }));
  const chosen = shown.filter((l) => n(entries[l.orderLineId]?.qty ?? "") > 0);
  const goods = chosen.reduce((t, l) => t + n(entries[l.orderLineId].qty) * l.goodsUnit, 0);
  const weight = chosen.reduce((t, l) => t + n(entries[l.orderLineId].weight), 0);
  const volume = chosen.reduce((t, l) => t + n(entries[l.orderLineId].volume), 0);

  function save() {
    setError(null);
    if (!chosen.length) return setError("Put at least one product on the shipment: enter how many units travel on it.");
    for (const l of chosen) {
      const e = entries[l.orderLineId];
      if (!locked && n(e.qty) > l.open) return setError(`${l.name} (${l.poNo}): only ${fmtQty(l.open)} still to ship.`);
      if (n(e.weight) < 0 || n(e.volume) < 0) return setError(`${l.name}: weight and volume cannot be negative.`);
    }
    if (etd && eta && eta < etd) return setError("The arrival date cannot be before the departure date.");
    start(async () => {
      const res = await saveShipment({
        shipmentId: initial?.shipmentId ?? null,
        mode, forwarderId: forwarderId || null, blNo, containerNo, originPort, destinationPort,
        etd: etd || null, eta: eta || null, boeNo, boeDate: boeDate || null, notes,
        lines: chosen.map((l) => {
          const e = entries[l.orderLineId];
          return { order_line_id: l.orderLineId, qty: n(e.qty), weight_kg: e.weight === "" ? null : Number(e.weight), volume_cbm: e.volume === "" ? null : Number(e.volume) };
        }),
      });
      if (res.error) return setError(res.error);
      router.push(`/supply/shipments/${res.id}?saved=1`);
    });
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
      <Card className="overflow-x-auto">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="font-semibold">What travels on this shipment</h2>
          <p className="text-sm text-slate-500">
            {locked
              ? "Goods have been received against this shipment, so only the packing list's weight and volume can change."
              : "Enter the units of each order line that travel on it; the rest can go on another shipment. Weight and volume come from the packing list and are used to spread freight and port costs."}
          </p>
        </div>
        {byPo.length === 0 ? (
          <div className="px-4 py-12 text-center text-sm text-slate-500">No approved purchase order has anything left to ship.</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
              <tr><th className="px-4 py-2.5">Product</th><th className="px-3 py-2.5 text-right">Still to ship</th><th className="px-3 py-2.5">Units</th><th className="px-3 py-2.5">Weight (kg)</th><th className="px-4 py-2.5">Volume (CBM)</th></tr>
            </thead>
            {byPo.map(([po, ls]) => (
              <tbody key={po} className="divide-y divide-slate-100 border-b border-slate-200">
                <tr className="bg-slate-50/60"><td colSpan={5} className="px-4 py-1.5 text-xs font-medium text-slate-500"><span className="font-mono">{po}</span> · {ls[0].supplierName}</td></tr>
                {ls.map((l) => {
                  const e = entries[l.orderLineId];
                  const over = !locked && n(e.qty) > l.open;
                  const off = !locked && l.open <= 0 && !n(e.qty);
                  return (
                    <tr key={l.orderLineId} className={cn(off && "opacity-50")}>
                      <td className="px-4 py-2.5"><div className="font-medium">{l.name}</div><div className="text-xs text-slate-500"><span className="font-mono">{l.sku}</span> · ordered {fmtQty(l.ordered)} · {inr(l.goodsUnit)} per unit</div></td>
                      <td className="tabular px-3 py-2.5 text-right">{fmtQty(l.open)} {l.unit}</td>
                      <td className="px-3 py-2.5"><Input aria-label={`${l.name} units`} type="number" min={0} step="any" inputMode="decimal" disabled={locked || off} value={e.qty} onChange={(ev) => set(l.orderLineId, { qty: ev.target.value })} className={cn("tabular h-9 w-24", over && "border-red-400")} /></td>
                      <td className="px-3 py-2.5"><Input aria-label={`${l.name} weight`} type="number" min={0} step="any" inputMode="decimal" disabled={off} value={e.weight} onChange={(ev) => set(l.orderLineId, { weight: ev.target.value })} className="tabular h-9 w-24" /></td>
                      <td className="px-4 py-2.5"><Input aria-label={`${l.name} volume`} type="number" min={0} step="any" inputMode="decimal" disabled={off} value={e.volume} onChange={(ev) => set(l.orderLineId, { volume: ev.target.value })} className="tabular h-9 w-24" /></td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        )}
        {!locked && byPo.length > 0 && (
          <div className="flex justify-end border-t border-slate-100 px-4 py-2">
            <button type="button" className="text-xs font-semibold text-fuchsia-700 hover:underline"
              onClick={() => setEntries((cur) => Object.fromEntries(Object.entries(cur).map(([id, e]) => {
                const l = lines.find((x) => x.orderLineId === id);
                return [id, { ...e, qty: l && l.open > 0 ? String(l.open) : e.qty }];
              })))}>
              Everything still to ship
            </button>
          </div>
        )}
      </Card>

      <div className="space-y-6 xl:sticky xl:top-6 xl:self-start">
        <Card className="space-y-4 p-5">
          <div>
            <Label>Travels by</Label>
            <div className="flex h-10 rounded-lg border border-slate-300 p-0.5 text-sm">
              {MODES.map((m) => (
                <button key={m} type="button" onClick={() => setMode(m)} className={cn("flex-1 rounded-md px-2", mode === m ? "bg-primary text-on-fill" : "text-slate-600")}>{SHIPMENT_MODE[m]}</button>
              ))}
            </div>
          </div>
          <div>
            <Label htmlFor="fw" hint="optional">Forwarder</Label>
            <Select id="fw" value={forwarderId} onChange={(e) => setForwarderId(e.target.value)}>
              <option value="">Not chosen yet</option>
              {forwarders.filter((f) => f.kind === "freight" || f.id === forwarderId).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              {forwarders.some((f) => f.kind !== "freight" && f.id !== forwarderId) && (
                <optgroup label="Other suppliers">
                  {forwarders.filter((f) => f.kind !== "freight" && f.id !== forwarderId).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </optgroup>
              )}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className={mode === "sea" ? "" : "col-span-2"}><Label htmlFor="bl" hint="optional">{DOC_LABEL[mode]}</Label><Input id="bl" value={blNo} onChange={(e) => setBlNo(e.target.value)} /></div>
            {mode === "sea" && <div><Label htmlFor="cn" hint="optional">Container no.</Label><Input id="cn" value={containerNo} onChange={(e) => setContainerNo(e.target.value.toUpperCase())} className="font-mono" /></div>}
            <div><Label htmlFor="op" hint="optional">From</Label><Input id="op" value={originPort} onChange={(e) => setOriginPort(e.target.value)} placeholder="Shenzhen" /></div>
            <div><Label htmlFor="dp" hint="optional">To</Label><Input id="dp" value={destinationPort} onChange={(e) => setDestinationPort(e.target.value)} placeholder="Nhava Sheva" /></div>
            <div><Label htmlFor="etd" hint="optional">Departure (ETD)</Label><Input id="etd" type="date" value={etd} onChange={(e) => setEtd(e.target.value)} /></div>
            <div><Label htmlFor="eta" hint="optional">Arrival (ETA)</Label><Input id="eta" type="date" value={eta} onChange={(e) => setEta(e.target.value)} /></div>
            <div><Label htmlFor="boe" hint="optional">Bill of Entry no.</Label><Input id="boe" value={boeNo} onChange={(e) => setBoeNo(e.target.value)} /></div>
            <div><Label htmlFor="boed" hint="optional">Bill of Entry date</Label><Input id="boed" type="date" value={boeDate} onChange={(e) => setBoeDate(e.target.value)} /></div>
          </div>
          <div><Label htmlFor="sn" hint="optional">Notes</Label><Textarea id="sn" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        </Card>

        <Card className="overflow-hidden">
          <div className="hero-blue px-5 py-4 text-white">
            <div className="text-sm text-white/85">Goods on this shipment</div>
            <div className="tabular text-3xl font-semibold tracking-tight">{inr(goods)}</div>
            <div className="text-xs text-white/85">
              {chosen.length} line{chosen.length === 1 ? "" : "s"} · {fmtQty(chosen.reduce((t, l) => t + n(entries[l.orderLineId].qty), 0))} units
              {weight ? ` · ${fmtQty(weight)} kg` : ""}{volume ? ` · ${fmtQty(volume)} CBM` : ""}
            </div>
          </div>
          <div className="space-y-3 p-5">
            {error && <Alert>{error}</Alert>}
            <Button className="h-11 w-full bg-primary hover:bg-primary-hover" disabled={pending} onClick={save}>
              <Ship className="size-4" /> {pending ? "Saving…" : initial ? "Save shipment" : "Create shipment"}
            </Button>
            <p className="text-center text-xs text-slate-400">Goods value is at each order&apos;s frozen rate. Add freight, duty and other costs on the shipment page.</p>
          </div>
        </Card>
      </div>
    </div>
  );
}
