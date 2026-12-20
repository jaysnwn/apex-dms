"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LocateFixed } from "lucide-react";
import { toast } from "sonner";
import { Button, Card, Input } from "@/components/ui";
import { EmptyState } from "@/components/empty-state";
import { saveLateAfter, saveOfficePlace } from "@/lib/office-actions";

type Place = { id: string | null; name: string; lat: number; lng: number; radius: number; active: boolean };

export function PlacesEditor({ places, lateAfter }: { places: Place[]; lateAfter: string }) {
  const router = useRouter();
  const [edit, setEdit] = useState<Place | null>(null);
  const [late, setLate] = useState(lateAfter);
  const [pending, start] = useTransition();
  const [locating, setLocating] = useState(false);

  function here() {
    if (!edit || !("geolocation" in navigator)) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setLocating(false); setEdit({ ...edit, lat: Number(p.coords.latitude.toFixed(6)), lng: Number(p.coords.longitude.toFixed(6)) }); toast.success(`Location set (±${Math.round(p.coords.accuracy)} m)`); },
      () => { setLocating(false); toast.error("Allow location for this app and try again."); },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  }
  function save() {
    if (!edit) return;
    start(async () => {
      const r = await saveOfficePlace(edit);
      if (r.error) { toast.error(r.error); return; }
      toast.success("Office place saved");
      setEdit(null);
      router.refresh();
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Office places</h2>
          <Button size="sm" onClick={() => setEdit({ id: null, name: "Office", lat: NaN, lng: NaN, radius: 150, active: true })}>Add a place</Button>
        </div>
        <Card>
          {places.length === 0 ? (
            <EmptyState art="check" title="No office place yet">Add the office: stand inside it with your phone and tap “Use my location”. Until then nobody is asked to check in.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {places.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <span>
                    <span className="font-medium">{p.name}</span>{!p.active && <span className="ml-2 text-xs text-text-3">(not in use)</span>}
                    <span className="block text-xs text-text-2">{p.lat.toFixed(5)}, {p.lng.toFixed(5)} · within {p.radius} m</span>
                  </span>
                  <Button size="sm" variant="secondary" onClick={() => setEdit(p)}>Change</Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>

      <div className="space-y-6 self-start">
        {edit && (
          <Card className="p-5">
            <h2 className="mb-1 font-semibold">{edit.id ? "Change place" : "New place"}</h2>
            <p className="mb-4 text-[13px] text-text-2">Check-in works only inside this circle.</p>
            <div className="space-y-3">
              <div>
                <label htmlFor="pl-name" className="mb-1.5 block text-[13px] font-medium text-text">Name</label>
                <Input id="pl-name" value={edit.name} maxLength={60} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
              </div>
              <div>
                <span className="mb-1.5 block text-[13px] font-medium text-text">Location</span>
                <Button variant="secondary" onClick={here} disabled={locating}><LocateFixed className="size-4" aria-hidden />{locating ? "Finding…" : "Use my location"}</Button>
                <p className="mt-1 text-xs text-text-3">{Number.isFinite(edit.lat) ? `${edit.lat}, ${edit.lng}` : "Stand inside the office and tap the button."}</p>
              </div>
              <div>
                <label htmlFor="pl-radius" className="mb-1.5 block text-[13px] font-medium text-text">Radius (m)</label>
                <Input id="pl-radius" type="number" min={30} max={2000} value={edit.radius} onChange={(e) => setEdit({ ...edit, radius: Number(e.target.value) })} className="max-w-32" />
                <p className="mt-1 text-xs text-text-3">150 m suits most offices; phones are often 50–100 m off indoors.</p>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-primary" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />
                In use
              </label>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setEdit(null)} disabled={pending}>Cancel</Button>
                <Button onClick={save} disabled={pending || !edit.name.trim() || !Number.isFinite(edit.lat)}>{pending ? "Saving…" : "Save"}</Button>
              </div>
            </div>
          </Card>
        )}
        <Card className="p-5">
          <h2 className="mb-1 font-semibold">Late after</h2>
          <p className="mb-3 text-[13px] text-text-2">Office check-ins after this time are marked Late.</p>
          <div className="flex gap-2">
            <Input type="time" value={late} onChange={(e) => setLate(e.target.value)} className="max-w-36" aria-label="Late after" />
            <Button variant="secondary" disabled={pending || late === lateAfter} onClick={() => start(async () => {
              const r = await saveLateAfter(late);
              if (r.error) toast.error(r.error); else { toast.success(`Late after ${late}`); router.refresh(); }
            })}>Save</Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
