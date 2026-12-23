import { inr } from "@/lib/format";

// The working of a collection incentive (hr_commission_calc): what was collected,
// what was left out and why, the base without GST and the incentive on it.
export type CommissionWorking = {
  rate: number; max_days: number | null; month: string; from: string; to: string; as_of: string;
  received: number; personal: number; own_business: number; listed: number; unallocated: number; too_old: number;
  collected: number; base: number; receipts: number; amount: number;
  shops: { shop: string; collected: number; base: number }[];
};

export function asCommission(j: unknown): CommissionWorking | null {
  if (!j || typeof j !== "object" || !("base" in j) || !("rate" in j)) return null;
  return j as CommissionWorking;
}

const rupees = (n: number) => inr(n, { decimals: false });

export function CommissionWorkingView({ w, estimate, shops = 0 }: { w: CommissionWorking; estimate?: string | null; shops?: number }) {
  const left: [string, number][] = [
    ["Personal customers", Number(w.personal)],
    ["Own business (own purchases)", Number(w.own_business)],
    ["Shops left out", Number(w.listed)],
    [`Bills older than ${w.max_days ?? 0} days`, Number(w.too_old)],
    ["Not yet set against a bill", Number(w.unallocated)],
  ];
  return (
    <div className="mb-1.5 ml-3 border-l-2 border-slate-200 pl-3 text-xs text-text-2">
      {estimate && <p className="mb-0.5 font-medium text-amber-700">{estimate}</p>}
      <div className="flex justify-between gap-3 py-0.5"><span>Collected and verified ({w.receipts} receipt{Number(w.receipts) === 1 ? "" : "s"})</span><span className="tabular">{rupees(w.collected)}</span></div>
      <div className="flex justify-between gap-3 py-0.5"><span>Without GST</span><span className="tabular">{rupees(w.base)}</span></div>
      <div className="flex justify-between gap-3 py-0.5 font-medium text-text"><span>{Number(w.rate)}% incentive</span><span className="tabular">{rupees(w.amount)}</span></div>
      {left.filter(([, v]) => v > 0).map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3 py-0.5"><span>Not counted · {k}</span><span className="tabular">{rupees(v)}</span></div>
      ))}
      {shops > 0 && w.shops?.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer">By shop ({w.shops.length})</summary>
          <ul className="mt-1 max-h-60 overflow-auto">
            {w.shops.slice(0, shops).map((s) => (
              <li key={s.shop} className="flex justify-between gap-3 py-0.5"><span className="truncate">{s.shop}</span><span className="tabular">{rupees(s.collected)} · {rupees(s.base)} w/o GST</span></li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
