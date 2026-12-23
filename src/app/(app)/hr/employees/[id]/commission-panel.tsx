"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Alert, Button, Card, Input, Label } from "@/components/ui";
import { askConfirm } from "@/components/confirm";
import { addCommission, deleteCommission } from "@/lib/hr-actions";
import { inr } from "@/lib/format";
import { monthLabel } from "@/lib/incentive";
import { CommissionWorkingView, type CommissionWorking } from "../../commission-working";

type Rule = { id: string; effective_from: string; rate_pct: number; max_days: number | null; exclude_retailers: string[]; note: string | null };
type Shop = { id: string; shop_name: string };

// Collection incentive: a % of the money collected, without GST. Each rule
// applies from its month until the next one; 0% stops it.
export function CommissionPanel({ employeeId, rules, shops, joinMonth, figures }: {
  employeeId: string; rules: Rule[]; shops: Shop[]; joinMonth: string;
  figures: { month: string; working: CommissionWorking | null }[];
}) {
  const router = useRouter();
  const current = rules[0];
  const [open, setOpen] = useState(false);
  const [m, setM] = useState(rules.length ? "" : joinMonth);
  const [rate, setRate] = useState(current ? String(Number(current.rate_pct)) : "");
  const [days, setDays] = useState(current?.max_days ? String(current.max_days) : "");
  const [exclude, setExclude] = useState<string[]>(current?.exclude_retailers ?? []);
  const [find, setFind] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const shopName = useMemo(() => new Map(shops.map((s) => [s.id, s.shop_name])), [shops]);
  const shown = shops.filter((s) => exclude.includes(s.id) || s.shop_name.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 80);

  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-semibold">Collection incentive</h2>
        {!open && <Button size="sm" variant="secondary" onClick={() => setOpen(true)}><Plus className="size-4" /> {current ? "Change" : "Set up"}</Button>}
      </div>
      {current && Number(current.rate_pct) > 0 ? (
        <>
          <p className="tabular text-2xl font-bold">{Number(current.rate_pct)}%<span className="ml-1 text-sm font-normal text-text-2">of money collected, without GST</span></p>
          <p className="mt-1 text-xs text-text-2">
            {current.max_days ? `Only on bills paid within ${current.max_days} days.` : "Any bill age."}{" "}
            Personal customers and the business&apos;s own purchases never count.
            {current.exclude_retailers.length > 0 && <> Left out: {current.exclude_retailers.map((id) => shopName.get(id) ?? "a removed shop").join(", ")}.</>}
          </p>
        </>
      ) : <p className="text-sm text-text-2">{current ? "Stopped (0%)." : "None. Set a % to pay an incentive on the money collected."}</p>}

      {figures.some((f) => f.working) && (
        <div className="mt-4 space-y-3 border-t border-slate-100 pt-3 text-sm">
          {figures.map((f) => f.working && (
            <div key={f.month}>
              <div className="flex justify-between gap-2 font-medium"><span>{monthLabel(f.month)}</span><span className="tabular">{inr(f.working.amount, { decimals: false })}</span></div>
              <CommissionWorkingView w={f.working} shops={50} />
            </div>
          ))}
          <p className="text-xs text-text-2">Worked out now from receipts verified by the office. Payroll adds it to the month&apos;s payslip.</p>
        </div>
      )}

      {open && (
        <div className="mt-4 space-y-3 rounded-lg border border-slate-200 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="cm-m">From month</Label><Input id="cm-m" type="month" value={m} onChange={(e) => setM(e.target.value)} /></div>
            <div><Label htmlFor="cm-r" hint="0 stops it">Incentive %</Label><Input id="cm-r" type="number" min={0} max={50} step="0.01" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></div>
            <div><Label htmlFor="cm-d" hint="optional">Bills paid within (days)</Label><Input id="cm-d" type="number" min={1} max={730} step="1" inputMode="numeric" placeholder="Any age" value={days} onChange={(e) => setDays(e.target.value)} /></div>
            <div><Label htmlFor="cm-n" hint="optional">Note</Label><Input id="cm-n" maxLength={200} placeholder="As per offer letter …" value={note} onChange={(e) => setNote(e.target.value)} /></div>
          </div>
          <div>
            <Label htmlFor="cm-f" hint={`${exclude.length} left out`}>Shops left out</Label>
            <Input id="cm-f" placeholder="Search shops" value={find} onChange={(e) => setFind(e.target.value)} />
            <ul className="mt-2 max-h-48 overflow-auto rounded-lg border border-slate-200 text-sm">
              {shown.map((s) => (
                <li key={s.id}>
                  <label className="flex cursor-pointer items-center gap-2 px-3 py-1.5 hover:bg-slate-50">
                    <input type="checkbox" checked={exclude.includes(s.id)}
                      onChange={(e) => setExclude((x) => e.target.checked ? [...x, s.id] : x.filter((y) => y !== s.id))} />
                    {s.shop_name}
                  </label>
                </li>
              ))}
              {shown.length === 0 && <li className="px-3 py-2 text-text-2">No shop matches.</li>}
            </ul>
          </div>
          <p className="text-xs text-text-2">Counts money received and verified in the month, on bills of every shop, with each bill&apos;s GST taken out. Personal customers and the business&apos;s own purchases are always left out.</p>
          {error && <Alert>{error}</Alert>}
          <div className="flex gap-2">
            <Button disabled={pending || rate === "" || !m} onClick={() => start(async () => {
              setError(null);
              const r = await addCommission({ employeeId, month: m, rate: Number(rate), maxDays: days ? Number(days) : null, exclude, note });
              if (!r.ok) return setError(r.error);
              setOpen(false); setNote(""); router.refresh();
            })}>{pending ? "Saving…" : "Save"}</Button>
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </div>
      )}

      {rules.length > 0 && (
        <ul className="mt-4 divide-y divide-slate-100 text-sm">
          {rules.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 py-2">
              <span>From {monthLabel(c.effective_from)}{c.note && <span className="block text-xs text-text-2">{c.note}</span>}</span>
              <span className="flex items-center gap-2">
                <span className="tabular font-medium">{Number(c.rate_pct)}%{c.max_days ? ` · ${c.max_days} days` : ""}</span>
                <button className="grid size-8 place-items-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove this incentive rule"
                  onClick={async () => {
                    if (!(await askConfirm(`Remove the incentive rule from ${monthLabel(c.effective_from)}?`, { confirmLabel: "Remove", danger: true }))) return;
                    const r = await deleteCommission(c.id);
                    if (!r.ok) setError(r.error); else router.refresh();
                  }}><Trash2 className="size-4" /></button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {!open && error && <div className="mt-3"><Alert>{error}</Alert></div>}
    </Card>
  );
}
