"use client";

import { useState } from "react";
import { FileText } from "lucide-react";
import { cn } from "@/components/ui";
import { inr } from "@/lib/format";
import { Sheet } from "../../ui";
import { ShareToShop } from "../../share-to-shop";

type Period = "month" | "3m" | "all";
const PERIODS: { k: Period; label: string }[] = [
  { k: "month", label: "This month" },
  { k: "3m", label: "Last 3 months" },
  { k: "all", label: "Full statement" },
];

function istToday() {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}
function query(p: Period, today: string) {
  if (p === "all") return `period=all&to=${today}`;
  const d = new Date(today + "T00:00:00Z");
  if (p === "3m") d.setUTCMonth(d.getUTCMonth() - 2);
  const from = d.toISOString().slice(0, 8) + "01";
  return `from=${from}&to=${today}`;
}

// The shop's account statement: download it, or send it to the shop on WhatsApp.
export function StatementButton({ retailerId, shop, mobile, outstanding, look = "tile" }: { retailerId: string; shop: string; mobile: string | null; outstanding: number; look?: "tile" | "button" }) {
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<Period>("3m");
  const today = istToday();
  const q = query(period, today);
  return (
    <>
      {look === "tile" ? (
        <button onClick={() => setOpen(true)} className="flex flex-col items-center gap-1 py-3 text-slate-700 active:bg-slate-50"><FileText className="size-5 text-slate-500" /> Statement</button>
      ) : (
        <button onClick={() => setOpen(true)} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-surface font-semibold ring-1 ring-slate-300 active:bg-slate-50"><FileText className="size-5" /> Statement</button>
      )}
      {open && (
        <Sheet title="Account statement" onClose={() => setOpen(false)}>
          <div className="space-y-4 pb-2">
            <p className="text-sm text-slate-600"><b>{shop}</b> · balance <span className="tabular font-semibold">{inr(outstanding, { decimals: false })}</span></p>
            <div className="grid grid-cols-3 gap-2">
              {PERIODS.map((p) => (
                <button key={p.k} onClick={() => setPeriod(p.k)} className={cn("h-11 rounded-xl text-sm font-semibold", period === p.k ? "bg-primary text-on-fill" : "bg-surface ring-1 ring-slate-300")}>{p.label}</button>
              ))}
            </div>
            <ShareToShop key={q} kind="statement" id={retailerId} query={q} shop={shop} mobile={mobile} label="Account statement"
              fallbackText={`Account statement for ${shop}: balance ${inr(outstanding, { decimals: false })}.`} />
          </div>
        </Sheet>
      )}
    </>
  );
}
