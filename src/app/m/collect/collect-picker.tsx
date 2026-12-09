"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronRight, HandCoins, MapPin, Search, X } from "lucide-react";
import { cn } from "@/components/ui";
import { inr } from "@/lib/format";
import type { Outlet } from "../data";
import { cacheGet, cacheSet } from "../outbox";
import { CollectSheet } from "../collect-sheet";

const KEY = "dms-m-outlets";

// Collect from any shop: search, tap, enter the amount. Shops that owe money
// come first (today's route, then the most overdue).
export function CollectPicker({ initial }: { initial: Outlet[] | null }) {
  const [outlets, setOutlets] = useState<Outlet[]>(initial ?? []);
  const [q, setQ] = useState("");
  const [f, setF] = useState<"due" | "all">("due");
  const [pick, setPick] = useState<Outlet | null>(null);

  useEffect(() => {
    if (initial) { cacheSet(KEY, initial); setOutlets(initial); }
    else setOutlets(cacheGet<Outlet[]>(KEY) ?? []);
  }, [initial]);

  const t = q.trim().toLowerCase();
  const list = useMemo(() => outlets
    .filter((o) => (f === "all" || t || o.outstanding > 0) && (!t || [o.shop_name, o.owner_name, o.city, o.mobile, o.code].some((x) => x?.toLowerCase().includes(t))))
    .sort((a, b) => Number(b.onRouteToday) - Number(a.onRouteToday) || b.overdue - a.overdue || b.outstanding - a.outstanding || a.shop_name.localeCompare(b.shop_name)),
  [outlets, f, t]);
  const dueTotal = outlets.reduce((s, o) => s + Math.max(0, o.overdue), 0);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 rounded-3xl bg-emerald-600 p-4 text-white shadow-md">
        <span className="grid size-12 place-items-center rounded-2xl bg-white/20"><HandCoins className="size-7" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-bold">Collect payment</span>
          <span className="block text-sm text-white/85">Any shop, on your route or not · overdue in all shops {inr(dueTotal, { decimals: false })}</span>
        </span>
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search shop, owner, village, mobile" className="h-12 w-full rounded-2xl border border-slate-200 bg-surface pr-10 pl-12 text-base shadow-sm outline-none focus:border-primary" />
        {q && <button onClick={() => setQ("")} className="absolute top-1/2 right-2 grid size-9 -translate-y-1/2 place-items-center text-slate-400" aria-label="Clear"><X className="size-5" /></button>}
      </div>
      <div className="flex gap-2">
        <button onClick={() => setF("due")} className={cn("h-9 rounded-full px-4 text-sm font-semibold", f === "due" ? "bg-primary text-on-fill" : "bg-surface ring-1 ring-slate-200")}>Owes money</button>
        <button onClick={() => setF("all")} className={cn("h-9 rounded-full px-4 text-sm font-semibold", f === "all" ? "bg-primary text-on-fill" : "bg-surface ring-1 ring-slate-200")}>All shops · {outlets.length}</button>
      </div>
      <ul className="overflow-hidden rounded-2xl bg-surface shadow-sm ring-1 ring-slate-200/70">
        {list.slice(0, 300).map((o) => (
          <li key={o.id} className="border-b border-slate-100 last:border-0">
            <button onClick={() => setPick(o)} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-slate-50">
              <span className={cn("grid size-11 shrink-0 place-items-center rounded-2xl text-base font-bold", o.overdue > 0 ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700")}>{o.shop_name.slice(0, 1).toUpperCase()}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{o.shop_name}</span>
                <span className="flex items-center gap-1 truncate text-xs text-slate-500">
                  {o.onRouteToday && <MapPin className="size-3 text-sky-600" />}
                  {[o.owner_name, o.city, o.mine ? null : "not on your route"].filter(Boolean).join(" · ")}
                </span>
              </span>
              <span className="text-right">
                <span className={cn("tabular block text-sm font-bold", o.overdue > 0 ? "text-red-700" : "text-slate-800")}>{inr(o.outstanding, { decimals: false })}</span>
                <span className="block text-xs text-slate-400">{o.overdue > 0 ? `overdue ${inr(o.overdue, { decimals: false })}` : "balance"}</span>
              </span>
              <ChevronRight className="size-5 text-slate-300" />
            </button>
          </li>
        ))}
        {list.length === 0 && <li className="p-6 text-center text-sm text-slate-500">{t ? `No shop matches “${q}”.` : "No shop owes money right now. 🎉"}</li>}
      </ul>
      {pick && <CollectSheet retailerId={pick.id} shop={pick.shop_name} outstanding={pick.outstanding} overdue={pick.overdue} onClose={() => setPick(null)} />}
    </div>
  );
}
