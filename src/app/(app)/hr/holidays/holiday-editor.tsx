"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Alert, Button, Card, Input, Label } from "@/components/ui";
import { askConfirm } from "@/components/confirm";
import { addHolidays, deleteHoliday } from "@/lib/hr-actions";
import { fyEnd, fyStart } from "@/lib/hr";

type Holiday = { id: string; holiday_date: string; name: string };

// National holidays on fixed dates; festivals move every year, so they are added by hand.
function fixedHolidays(fy: string) {
  const a = Number(`20${fy.slice(0, 2)}`);
  const b = a + 1;
  return [
    { date: `${a}-05-01`, name: "Maharashtra Day" },
    { date: `${a}-08-15`, name: "Independence Day" },
    { date: `${a}-10-02`, name: "Gandhi Jayanti" },
    { date: `${a}-12-25`, name: "Christmas" },
    { date: `${b}-01-26`, name: "Republic Day" },
  ];
}

function dayText(d: string) {
  return new Date(d + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

export function HolidayEditor({ fy, holidays, canEdit, today }: { fy: string; holidays: Holiday[]; canEdit: boolean; today: string }) {
  const router = useRouter();
  const [d, setD] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const have = new Set(holidays.map((h) => h.holiday_date));
  const missing = fixedHolidays(fy).filter((h) => !have.has(h.date));
  const run = (fn: () => Promise<{ ok?: boolean; error?: string }>, after?: () => void) => start(async () => {
    setError(null);
    const r = await fn();
    if (!r.ok) return setError(r.error ?? "Something went wrong");
    after?.(); router.refresh();
  });
  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Date</th><th className="px-3 py-2.5">Holiday</th>{canEdit && <th className="px-4 py-2.5" />}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {holidays.length === 0 && <tr><td colSpan={3} className="px-4 py-10 text-center text-slate-500">No holidays entered for this year.</td></tr>}
            {holidays.map((h) => (
              <tr key={h.id} className={h.holiday_date < today ? "text-slate-500" : undefined}>
                <td className="tabular px-4 py-2.5 whitespace-nowrap">{dayText(h.holiday_date)}</td>
                <td className="px-3 py-2.5 font-medium">{h.name}</td>
                {canEdit && (
                  <td className="px-4 py-2.5 text-right">
                    <button className="grid size-8 place-items-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${h.name}`} disabled={pending}
                      onClick={async () => { if (await askConfirm(`Remove ${h.name}? Leave on that day will count it as a working day.`, { confirmLabel: "Remove", danger: true })) run(() => deleteHoliday(h.id)); }}>
                      <Trash2 className="size-4" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {canEdit && (
        <div className="space-y-4">
          <Card className="space-y-3 p-5">
            <h2 className="font-semibold">Add a holiday</h2>
            <div><Label htmlFor="hd-d">Date</Label><Input id="hd-d" type="date" min={fyStart(fy)} max={fyEnd(fy)} value={d} onChange={(e) => setD(e.target.value)} /></div>
            <div><Label htmlFor="hd-n">Name</Label><Input id="hd-n" maxLength={60} placeholder="Diwali, Gudi Padwa, Ganesh Chaturthi …" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <Button disabled={pending || !d || !name.trim()} onClick={() => run(() => addHolidays([{ date: d, name }]), () => { setD(""); setName(""); })}><Plus className="size-4" /> Add holiday</Button>
            {error && <Alert>{error}</Alert>}
          </Card>
          {missing.length > 0 && (
            <Card className="p-5">
              <h2 className="mb-2 font-semibold">National holidays</h2>
              <p className="mb-3 text-sm text-text-2">{missing.map((h) => `${h.name} (${new Date(h.date + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })})`).join(", ")}</p>
              <Button variant="secondary" disabled={pending} onClick={() => run(() => addHolidays(missing))}>Add these {missing.length}</Button>
            </Card>
          )}
          <p className="text-xs text-text-2">Holidays are paid days off: leave over a holiday does not use it up, and daily-wage staff are paid for it. Once a month&apos;s payroll is approved its holidays cannot change.</p>
        </div>
      )}
    </div>
  );
}
