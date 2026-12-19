import Link from "next/link";
import { CheckCircle2, ChevronRight, CircleDashed, ClipboardList, HandCoins, MapPin, Navigation, Plus, Receipt, ShoppingBag, Sparkles, Target, TrendingUp } from "lucide-react";
import { date, inr, inrCompact } from "@/lib/format";
import { ORDER_STATUS, PAYMENT_METHOD } from "@/lib/status";
import { Badge, cn } from "@/components/ui";
import type { HomeData } from "./data";
import { TargetCarousel } from "./target-carousel";
import { Reveal } from "@/components/anim/reveal";
import { CountUp } from "@/components/anim/count-up";

export function HomeView({ h, firstName }: { h: HomeData; firstName: string }) {
  const hour = new Date(Date.now() + 5.5 * 3600 * 1000).getUTCHours();
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <Reveal className="space-y-4">
      <p className="px-1 text-sm text-text-2">{greet}, <span className="font-medium text-slate-800">{firstName}</span> · {date(h.today)}</p>

      {/* ---------- 1. Targets: today / week / month ---------- */}
      {h.progress ? (
        <TargetCarousel p={h.progress} firstName={firstName} />
      ) : (
        <section className="rounded-3xl hero-blue p-5 text-white shadow-lg">
          <span className="flex items-center gap-1.5 text-sm font-medium text-white/85"><Target className="size-4" /> My targets</span>
          <p className="mt-2 text-sm text-white/85">Targets could not be loaded. Pull down to refresh.</p>
        </section>
      )}

      {/* ---------- 2. Incentive this month ---------- */}
      {h.incentive && (
        <Link href="/m/incentive" className="block rounded-3xl bg-surface p-4 shadow-sm ring-1 ring-emerald-200 active:bg-emerald-50/40">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-sm font-semibold text-emerald-800"><Sparkles className="size-4" /> My incentive this month</span>
            <span className="flex items-center text-sm font-medium text-emerald-700">Details <ChevronRight className="size-4" /></span>
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <CountUp id="m-incentive" value={h.incentive.total} format="inr" className="tabular text-2xl font-bold text-slate-900" />
            <span className="tabular text-sm text-slate-500">of {inr(h.incentive.max_total, { decimals: false })}{h.incentive.is_final ? "" : " · so far"}</span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <IncRow ok={h.incentive.sales_earned > 0} label="Sales" value={`${Math.min(999, Math.floor((h.incentive.net_sales / Math.max(1, h.incentive.scheme.sales_target)) * 100))}%`} />
            <IncRow ok={h.incentive.billed_earned > 0} label="Shops billed" value={`${h.incentive.billed_shops}/${h.incentive.scheme.billed_target}`} />
            <IncRow ok={h.incentive.smart_earned > 0} label="Smart shops" value={`${h.incentive.smart_shops}/${h.incentive.scheme.smart_target}`} />
            <IncRow ok={h.incentive.collection_earned > 0} label="Collection" value={`${h.incentive.scheme.collection_basis === "collected" ? inrCompact(h.incentive.collected) : `${h.incentive.collection_pct.toFixed(0)}%`}${h.incentive.collection_earned ? ` · ${inr(h.incentive.collection_earned, { decimals: false })}` : ""}`} />
          </div>
        </Link>
      )}

      {/* ---------- 3. Two big buttons ---------- */}
      <section className="grid grid-cols-2 gap-3">
        <Link href="/m/collect" className="flex min-h-28 flex-col justify-between rounded-3xl bg-emerald-600 p-4 text-white shadow-md active:scale-[0.98]">
          <span className="grid size-12 place-items-center rounded-2xl bg-white/20"><HandCoins className="size-7" /></span>
          <span>
            <span className="block text-lg leading-tight font-bold">Collect payment</span>
            <span className="block text-xs text-white/85">Any shop · cash or UPI</span>
          </span>
        </Link>
        <Link href="/m/expenses?add=1" className="relative flex min-h-28 flex-col justify-between rounded-3xl bg-violet-600 p-4 text-white shadow-md active:scale-[0.98]">
          <span className="grid size-12 place-items-center rounded-2xl bg-white/20"><Receipt className="size-7" /></span>
          <span>
            <span className="block text-lg leading-tight font-bold">Log expense</span>
            <span className="block text-xs text-white/85">{h.expensesPending ? `${h.expensesPending} waiting for approval` : "Fuel, food, travel…"}</span>
          </span>
        </Link>
      </section>

      {/* ---------- Money to hand over ---------- */}
      {(h.withMe.count > 0 || h.withMe.rejected > 0) && (
        <Link href="/m/collections" className="block rounded-3xl bg-amber-50 p-4 shadow-sm ring-1 ring-amber-200 active:bg-amber-100">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-sm font-semibold text-amber-900"><HandCoins className="size-4" /> Hand over to office</span>
            <span className="flex items-center text-sm font-medium text-amber-800">Details <ChevronRight className="size-4" /></span>
          </div>
          {h.withMe.count > 0 ? (
            <>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="tabular text-2xl font-bold text-slate-900">{inr(h.withMe.total, { decimals: false })}</span>
                <span className="text-sm text-slate-600">{h.withMe.count} payment{h.withMe.count === 1 ? "" : "s"} not verified</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5 text-xs font-semibold">
                {Object.entries(h.withMe.byMethod).map(([m, v]) => (
                  <span key={m} className="tabular rounded-lg bg-surface px-2 py-1 text-slate-700 ring-1 ring-amber-200">{PAYMENT_METHOD[m] ?? m} {inr(v, { decimals: false })}</span>
                ))}
              </div>
            </>
          ) : (
            <div className="mt-1 text-sm text-slate-700">All your collections are verified.</div>
          )}
          {h.withMe.rejected > 0 && <div className="mt-2 rounded-xl bg-red-100 px-3 py-1.5 text-sm font-medium text-red-800">{h.withMe.rejected} payment{h.withMe.rejected === 1 ? " was" : "s were"} rejected by office — tap to see why</div>}
        </Link>
      )}

      {/* ---------- Take order ---------- */}
      <Link href="/m/order" className="flex items-center gap-4 rounded-3xl hero-blue p-4 text-white shadow-md active:scale-[0.99]">
        <span className="glass-tint grid size-14 place-items-center rounded-2xl"><Plus className="size-8" strokeWidth={2.5} /></span>
        <span className="flex-1">
          <span className="block text-lg font-bold">Take new order</span>
          <span className="block text-sm text-white/85">Quotation → invoice on the spot</span>
        </span>
        <ChevronRight className="size-6" />
      </Link>

      {/* ---------- Today ---------- */}
      <section className="rounded-3xl bg-surface p-4 shadow-sm ring-1 ring-slate-200/70">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">Today{h.today_.routeNames.length ? <span className="font-normal text-slate-500"> · {h.today_.routeNames.join(" + ")}</span> : null}</h2>
          <Link href="/m/route" className="flex items-center text-sm font-medium text-sky-700">My route <ChevronRight className="size-4" /></Link>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <Tile icon={MapPin} tone="bg-sunken text-text" value={`${h.progress?.daily.visits_done ?? 0}/${h.progress?.daily.visits_planned ?? 0}`} label="visits" />
          <Tile icon={ShoppingBag} tone="bg-sunken text-text" value={inr(h.today_.quoteValue, { decimals: false })} label={`${h.today_.quotes} order${h.today_.quotes === 1 ? "" : "s"}`} />
          <Link href="/m/orders?status=quotation" className="block"><Tile icon={ClipboardList} tone={h.pendingQuotes.count ? "bg-amber-50 text-amber-900" : "bg-sunken text-text"} value={String(h.pendingQuotes.count)} label="to invoice" /></Link>
        </div>
        {h.nextVisit ? (
          <Link href={`/m/outlets/${h.nextVisit.retailer_id}`} className="mt-3 flex items-center gap-3 rounded-2xl bg-sky-50 p-3 active:bg-sky-100">
            <span className="grid size-10 place-items-center rounded-xl bg-primary text-on-fill"><Navigation className="size-5" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-sky-700">Next visit</span>
              <span className="block truncate font-semibold text-slate-900">{h.nextVisit.shop_name}</span>
              {h.nextVisit.city && <span className="block text-xs text-slate-500">{h.nextVisit.city}</span>}
            </span>
            <ChevronRight className="size-5 text-sky-700" />
          </Link>
        ) : (
          <p className="mt-3 rounded-2xl bg-slate-50 p-3 text-sm text-slate-500">
            {(h.progress?.daily.visits_planned ?? 0) > 0 ? "All visits done for today. 🎉" : "No route planned for today. You can visit, sell to and collect from any shop."}
          </p>
        )}
      </section>

      {/* ---------- Recent orders ---------- */}
      <section className="rounded-3xl bg-surface shadow-sm ring-1 ring-slate-200/70">
        <div className="flex items-center justify-between px-4 pt-4 pb-2">
          <h2 className="flex items-center gap-2 font-semibold"><TrendingUp className="size-4 text-slate-400" /> Recent orders</h2>
          <Link href="/m/orders" className="text-sm font-medium text-sky-700">See all</Link>
        </div>
        {h.recent.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-slate-500">No orders yet. Tap <b>New order</b> to start.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {h.recent.map((o) => {
              const st = o.status === "quotation" ? { label: "Quotation", tone: "violet" as const } : ORDER_STATUS[o.status];
              return (
                <li key={o.id}>
                  <Link href={`/m/orders/${o.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-slate-50">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{o.shop_name}</span>
                      <span className="block text-xs text-slate-500">{date(o.created_at)} · {o.order_no.split("/").pop()}</span>
                    </span>
                    <span className="text-right">
                      <span className="tabular block font-semibold">{inr(o.grand_total, { decimals: false })}</span>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </Reveal>
  );
}

function IncRow({ ok, label, value }: { ok: boolean; label: string; value: string }) {
  return (
    <div className={cn("flex items-center justify-between rounded-xl px-2.5 py-2 text-xs", ok ? "bg-emerald-50 text-emerald-800" : "bg-slate-50 text-slate-600")}>
      <span className="flex items-center gap-1">{ok ? <CheckCircle2 className="size-3.5" /> : <CircleDashed className="size-3.5" />} {label}</span>
      <span className="tabular font-bold">{value}</span>
    </div>
  );
}

function Tile({ icon: Icon, tone, value, label }: { icon: typeof MapPin; tone: string; value: string; label: string }) {
  return (
    <div className={cn("rounded-2xl p-2.5", tone)}>
      <Icon className="mx-auto mb-1 size-4 opacity-80" />
      <div className="tabular truncate text-sm font-bold">{value}</div>
      <div className="text-xs opacity-80">{label}</div>
    </div>
  );
}
