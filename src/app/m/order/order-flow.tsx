"use client";
import * as m from "motion/react-m";
import { AnimatePresence } from "motion/react";
import { duration, ease, spring } from "@/lib/motion";
import { SuccessCheck } from "@/components/anim/success-check";

import { askConfirm } from "@/components/confirm";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle, ArrowLeft, ChevronRight, CloudOff, MapPin, MessageCircle, PackageX, Plus, RefreshCw, Search, Send, ShoppingCart, Store, Trash2, X,
} from "lucide-react";
import { cn } from "@/components/ui";
import { calcLine, orderTotals } from "@/lib/gst";
import { inr } from "@/lib/format";
import type { CatalogueItem, Outlet } from "../data";
import { loadCatalogue, submitQuotation, updateQuotation } from "../actions";
import { InvoiceNow } from "../invoice-now";
import { addToOutbox, cacheGet, cacheRemove, cacheSet } from "../outbox";
import { ShareQuote } from "../share-quote";
import { Sheet, Stepper } from "../ui";

type Catalogue = { items: CatalogueItem[]; maxDiscount: number; loadedAt: string };
type Cart = Record<string, { qty: number; discount: number }>;
export type EditQuote = { orderId: string; orderNo: string; brandId: string | null; brandName: string | null; retailerId: string; cart: Cart; credit: number; notes: string };
type DoneResult = { orderId?: string; orderNo?: string; total: number; offline: boolean; shop: string; mobile: string | null; lines: string[]; orders?: { orderId: string; orderNo: string; total: number; brand: string }[] };

const CAT_KEY = "dms-m-catalogue";
const OUT_KEY = "dms-m-outlets";
const DRAFT_KEY = "dms-m-draft";
const CREDIT = [0, 7, 15, 30];

export function OrderFlow({ initialOutlets, initialCatalogue, presetRetailer, companyName, edit }: { initialOutlets: Outlet[] | null; initialCatalogue: Catalogue | null; presetRetailer?: string; companyName?: string; edit?: EditQuote }) {
  const router = useRouter();
  const [outlets, setOutlets] = useState<Outlet[]>(initialOutlets ?? []);
  const [cat, setCat] = useState<Catalogue | null>(initialCatalogue);
  const [outletId, setOutletId] = useState<string | null>(edit?.retailerId ?? presetRetailer ?? null);
  const [cart, setCart] = useState<Cart>(edit?.cart ?? {});
  const [reviewing, setReviewing] = useState(false);
  const [done, setDone] = useState<DoneResult | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const restored = useRef(false);

  // Data: server copy when online, phone cache when offline.
  useEffect(() => {
    if (initialCatalogue) cacheSet(CAT_KEY, initialCatalogue);
    else setCat(cacheGet<Catalogue>(CAT_KEY));
    if (initialOutlets) cacheSet(OUT_KEY, initialOutlets);
    else setOutlets(cacheGet<Outlet[]>(OUT_KEY) ?? []);
  }, [initialCatalogue, initialOutlets]);

  // Keep an unfinished order if the app is closed by mistake.
  useEffect(() => {
    if (restored.current || edit) return;
    restored.current = true;
    const d = cacheGet<{ outletId: string; cart: Cart }>(DRAFT_KEY);
    if (d && (!presetRetailer || d.outletId === presetRetailer) && Object.keys(d.cart).length) {
      setOutletId(d.outletId);
      setCart(d.cart);
    }
  }, [presetRetailer, edit]);
  useEffect(() => {
    if (!edit && outletId && Object.keys(cart).length) cacheSet(DRAFT_KEY, { outletId, cart });
  }, [outletId, cart, edit]);

  const outlet = outlets.find((o) => o.id === outletId) ?? null;
  // Editing: one quotation is one brand, so only that brand's products are offered.
  const items = useMemo(() => (cat?.items ?? []).filter((i) => !edit?.brandId || i.brand_id === edit.brandId), [cat, edit]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const cartLines = Object.entries(cart).filter(([, l]) => l.qty > 0).map(([id, l]) => ({ item: byId.get(id)!, ...l })).filter((l) => l.item);
  const calc = cartLines.map((l) => calcLine(l.qty, l.item.price, l.item.price_mode, l.discount, l.item.gst_rate));
  const totals = orderTotals(calc, false);
  // One quotation per brand, each rounded to the rupee on its own: add the
  // rounded brand totals so the cart shows exactly what the quotations will.
  const perBrand = new Map<string, number>();
  cartLines.forEach((l, i) => perBrand.set(l.item.brand_id, (perBrand.get(l.item.brand_id) ?? 0) + calc[i].taxable + calc[i].tax));
  const grand = [...perBrand.values()].reduce((t, v) => t + Math.round(Math.round(v * 100) / 100), 0);
  const units = cartLines.reduce((t, l) => t + l.qty, 0);

  function setQty(id: string, qty: number) {
    setCart((c) => {
      const next = { ...c };
      if (qty <= 0) delete next[id];
      else next[id] = { qty, discount: c[id]?.discount ?? 0 };
      return next;
    });
  }

  async function refreshStock() {
    setRefreshing(true);
    try {
      const fresh = await loadCatalogue();
      setCat(fresh);
      cacheSet(CAT_KEY, fresh);
    } catch {
      /* offline */
    }
    setRefreshing(false);
  }

  function clearDraft() {
    setCart({});
    if (!edit) cacheRemove(DRAFT_KEY);
  }

  if (done) return <Done companyName={companyName} result={done} onNew={() => { setDone(null); setOutletId(null); }} onHome={() => router.push("/m")} />;

  // ----------------------------- Step 1: outlet -----------------------------
  if (!outlet) {
    return (
      <StepSlide step={1}>
        <StepBar step={1} />
        <PickOutlet outlets={outlets} onPick={(id) => { setOutletId(id); if (cacheGet<{ outletId: string }>(DRAFT_KEY)?.outletId !== id) setCart({}); }} />
      </StepSlide>
    );
  }

  // ---------------------------- Step 2: products ----------------------------
  return (
    <StepSlide step={2}>
    <StepBar step={reviewing ? 3 : 2} />
    <div className={cn(units > 0 && "pb-24")}>
      {edit && <p className="mb-2 rounded-2xl bg-violet-50 p-3 text-sm text-violet-900">Editing quotation <b className="font-mono">{edit.orderNo.split("/").pop()}</b>{edit.brandName ? ` · ${edit.brandName} products only` : ""}. Change quantities, add or remove products, then save.</p>}
      <button disabled={!!edit} onClick={async () => { if (!units || (await askConfirm("Change outlet? Products added so far will be cleared.", { confirmLabel: "Change outlet" }))) { clearDraft(); setOutletId(null); } }}
        className="mb-3 flex w-full items-center gap-3 rounded-2xl bg-surface p-3 text-left shadow-sm ring-1 ring-slate-200/70 active:bg-slate-50 disabled:active:bg-surface">
        <span className="grid size-10 place-items-center rounded-xl bg-primary-soft text-primary-text"><Store className="size-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-medium text-slate-500 uppercase">Order for</span>
          <span className="block truncate font-semibold">{outlet.shop_name}</span>
          <span className="block truncate text-xs text-slate-500">{[outlet.city, outlet.overdue > 0 ? `overdue ${inr(outlet.overdue, { decimals: false })}` : null].filter(Boolean).join(" · ")}</span>
        </span>
        {!edit && <span className="text-xs font-medium text-primary-text">Change</span>}
      </button>
      {outlet.status === "on_hold" && (
        <p className="mb-3 flex items-start gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="mt-0.5 size-4 shrink-0" /> This outlet is on hold. You can send the quotation, but the office must release the account before invoicing.</p>
      )}

      {!cat ? (
        <div className="rounded-2xl bg-surface p-6 text-center text-sm text-slate-500">No product list on this phone yet. Connect to the internet once to download it.</div>
      ) : (
        <Catalogue items={items} cart={cart} setQty={setQty} loadedAt={cat.loadedAt} onRefresh={refreshStock} refreshing={refreshing} />
      )}

      {/* Cart bar: springs up with the first product */}
      <AnimatePresence>
      {units > 0 && (
        <m.div
          key="cartbar"
          initial={{ y: 80, opacity: 0 }}
          animate={{ y: 0, opacity: 1, transition: spring.gentle }}
          exit={{ y: 80, opacity: 0, transition: { duration: duration.fast, ease: ease.in } }}
          className="fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-30 mx-auto max-w-md px-3">
          <button onClick={() => setReviewing(true)} className="hero-blue flex w-full items-center gap-3 rounded-2xl p-3 pl-4 shadow-[0_16px_32px_-12px_rgb(15_85_194/0.6)] transition-transform active:scale-[0.98]">
            <span className="relative grid size-10 place-items-center rounded-xl bg-white/15">
              <ShoppingCart className="size-5" />
              <m.span key={cartLines.length} initial={{ scale: 0.5 }} animate={{ scale: 1 }} transition={spring.snappy} className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-white text-xs font-bold text-blue-700">{cartLines.length}</m.span>
            </span>
            <span className="flex-1 text-left">
              <span className="tabular block text-lg leading-tight font-bold">{inr(grand, { decimals: false })}</span>
              <span className="block text-xs text-white/80">{units} unit{units === 1 ? "" : "s"} · incl. GST</span>
            </span>
            <span className="flex items-center gap-1 rounded-xl bg-white/15 px-4 py-2.5 font-semibold">Review <ChevronRight className="size-4" /></span>
          </button>
        </m.div>
      )}
      </AnimatePresence>

      {reviewing && (
        <Review
          outlet={outlet}
          lines={cartLines}
          calc={calc}
          totals={{ ...totals, grand }}
          maxDiscount={cat?.maxDiscount ?? 5}
          setQty={setQty}
          setDiscount={(id, d) => setCart((c) => ({ ...c, [id]: { ...c[id], discount: d } }))}
          onClose={() => setReviewing(false)}
          edit={edit}
          onSent={(r) => {
            if (edit) { router.push(`/m/orders/${edit.orderId}`); router.refresh(); return; }
            clearDraft(); setReviewing(false); setDone(r); router.refresh();
          }}
        />
      )}
    </div>
    </StepSlide>
  );
}

// Progress across the three steps: the filled part grows as you move on.
function StepBar({ step }: { step: 1 | 2 | 3 }) {
  const labels = ["Outlet", "Products", "Review"];
  return (
    <div className="mb-3 px-1" aria-label={`Step ${step} of 3: ${labels[step - 1]}`}>
      <div className="grid grid-cols-3 gap-1.5">
        {labels.map((l, i) => (
          <div key={l} className="h-1 overflow-hidden rounded-full bg-line">
            <m.div className="h-full origin-left rounded-full bg-primary" initial={false} animate={{ scaleX: i < step ? 1 : 0 }} transition={{ duration: duration.slow, ease: ease.out }} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 grid grid-cols-3 text-xs font-medium">
        {labels.map((l, i) => (
          <span key={l} className={cn(i === 1 && "text-center", i === 2 && "text-right", i < step ? "text-primary-text" : "text-text-3")}>{l}</span>
        ))}
      </div>
    </div>
  );
}

// Steps slide in from the right as you go forward.
function StepSlide({ step, children }: { step: number; children: React.ReactNode }) {
  return (
    <m.div key={step} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: duration.base, ease: ease.out }}>
      {children}
    </m.div>
  );
}

// ---------------------------------------------------------------------------
function PickOutlet({ outlets, onPick }: { outlets: Outlet[]; onPick: (id: string) => void }) {
  const [q, setQ] = useState("");
  const t = q.trim().toLowerCase();
  const match = (o: Outlet) => !t || [o.shop_name, o.owner_name, o.city, o.mobile, o.code].some((x) => x?.toLowerCase().includes(t));
  const today = outlets.filter((o) => o.onRouteToday && match(o));
  const rest = outlets.filter((o) => !o.onRouteToday && match(o));
  return (
    <div>
      <h1 className="mb-1 px-1 text-xl font-bold">New order</h1>
      <p className="mb-3 px-1 text-sm text-text-2">Which outlet?</p>
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search shop, owner, village or mobile" className="h-13 w-full rounded-2xl border border-slate-200 bg-surface pr-4 pl-12 text-base shadow-sm outline-none focus:border-primary focus:ring-4 focus:ring-primary/15" />
      </div>
      <Link href="/m/outlets/new?then=order" className="mb-4 flex items-center gap-3 rounded-2xl border-2 border-dashed border-blue-300 bg-blue-50/60 p-3 text-blue-800 active:bg-blue-100">
        <span className="grid size-10 place-items-center rounded-xl bg-primary text-on-fill"><Plus className="size-5" /></span>
        <span className="font-semibold">New outlet (not in the list)</span>
      </Link>
      {today.length > 0 && <Group title="On today's route" icon={MapPin} list={today} onPick={onPick} />}
      <Group title="My shops" icon={Store} list={rest.filter((o) => o.mine)} onPick={onPick} />
      <Group title="Other shops" icon={Store} list={rest.filter((o) => !o.mine)} onPick={onPick} />
      {outlets.length === 0 && <p className="rounded-2xl bg-surface p-6 text-center text-sm text-slate-500">No outlets yet. Add one above or ask your manager.</p>}
    </div>
  );
}

function Group({ title, icon: Icon, list, onPick }: { title: string; icon: typeof Store; list: Outlet[]; onPick: (id: string) => void }) {
  if (!list.length) return null;
  return (
    <section className="mb-4">
      <h2 className="mb-2 flex items-center gap-1.5 px-1 text-xs font-semibold tracking-wide text-slate-500 uppercase"><Icon className="size-3.5" /> {title} · {list.length}</h2>
      <ul className="overflow-hidden rounded-2xl bg-surface shadow-sm ring-1 ring-slate-200/70">
        {list.slice(0, 200).map((o) => {
          const blocked = o.status === "blocked";
          return (
            <li key={o.id} className="border-b border-slate-100 last:border-0">
              <button disabled={blocked} onClick={() => onPick(o.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-slate-50 disabled:opacity-50">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-slate-100 text-sm font-bold text-slate-600">{o.shop_name.slice(0, 1).toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{o.shop_name}</span>
                  <span className="block truncate text-xs text-slate-500">{[o.owner_name, o.city].filter(Boolean).join(" · ")}</span>
                </span>
                {blocked ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">Blocked</span>
                  : o.status === "on_hold" ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">On hold</span>
                  : o.overdue > 0 ? <span className="tabular rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">Due {inr(o.overdue, { decimals: false })}</span>
                  : <ChevronRight className="size-5 text-slate-300" />}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
function Catalogue({ items, cart, setQty, loadedAt, onRefresh, refreshing }: {
  items: CatalogueItem[]; cart: Cart; setQty: (id: string, q: number) => void; loadedAt: string; onRefresh: () => void; refreshing: boolean;
}) {
  const [q, setQ] = useState("");
  const [brand, setBrand] = useState<string>("all");
  const inStock = items.filter((i) => i.available > 0);
  const hidden = items.length - inStock.length;
  const brands = [...new Map(inStock.map((i) => [i.brand_id, i.brand_name])).entries()];
  const t = q.trim().toLowerCase();
  const list = inStock.filter((i) => (brand === "all" || i.brand_id === brand) && (!t || i.name.toLowerCase().includes(t) || i.sku.toLowerCase().includes(t) || (i.category ?? "").toLowerCase().includes(t)));
  const mins = Math.round((Date.now() - Date.parse(loadedAt)) / 60000);

  return (
    <div>
      <div className="sticky top-[68px] z-20 -mx-3 bg-slate-50/95 px-3 pt-1 pb-2 backdrop-blur">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search product or model" className="h-12 w-full rounded-2xl border border-slate-200 bg-surface pr-10 pl-12 text-base shadow-sm outline-none focus:border-primary focus:ring-4 focus:ring-primary/15" />
          {q && <button onClick={() => setQ("")} className="absolute top-1/2 right-3 -translate-y-1/2 text-slate-400" aria-label="Clear"><X className="size-5" /></button>}
        </div>
        <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto">
          {[["all", "All"] as [string, string], ...brands].map(([id, name]) => (
            <button key={id} onClick={() => setBrand(id)} className={cn("shrink-0 rounded-full px-4 py-1.5 text-sm font-semibold", brand === id ? "bg-primary text-on-fill" : "bg-surface text-slate-700 ring-1 ring-slate-200")}>
              {name}
            </button>
          ))}
        </div>
      </div>
      <p className="mb-2 flex items-center justify-between px-1 text-xs text-slate-500">
        <span>Only items in stock are shown</span>
        <button onClick={onRefresh} className="flex items-center gap-1 font-medium text-sky-700"><RefreshCw className={cn("size-3", refreshing && "animate-spin")} /> {mins < 1 ? "stock just now" : `stock ${mins} min ago`}</button>
      </p>

      <ul className="space-y-2">
        {list.map((i) => {
          const qty = cart[i.id]?.qty ?? 0;
          return (
            <li key={i.id} className={cn("flex items-center gap-3 rounded-2xl bg-surface p-3 shadow-sm ring-1 transition", qty ? "ring-2 ring-primary" : "ring-slate-200/70")}>
              {i.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={i.image_url} alt="" className="size-16 shrink-0 rounded-xl bg-slate-100 object-cover" loading="lazy" />
              ) : (
                <span className="grid size-16 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-slate-100 to-slate-200 text-lg font-bold text-slate-500">{i.brand_name.slice(0, 2).toUpperCase()}</span>
              )}
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 text-sm leading-snug font-semibold">{i.name}</div>
                <div className="truncate text-xs text-slate-500">{i.brand_name} · {i.sku}</div>
                <div className="mt-1 flex items-center gap-2">
                  <span className="tabular text-base font-bold">{inr(i.price, { decimals: i.price % 1 !== 0 })}</span>
                  <span className={cn("rounded-full px-1.5 py-0.5 text-xs font-semibold", i.available <= 5 ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800")}>{i.available} in stock</span>
                </div>
                {i.mrp > 0 && <div className="tabular text-xs text-slate-400">MRP {inr(i.mrp, { decimals: false })} · {i.price_mode === "inclusive" ? "incl." : "+"} GST</div>}
              </div>
              <div className="shrink-0">
                {qty === 0 ? (
                  <button onClick={() => setQty(i.id, 1)} className="h-10 rounded-xl bg-primary px-4 text-sm font-bold text-on-fill shadow-sm active:scale-95">ADD</button>
                ) : (
                  <Stepper value={qty} max={i.available} onChange={(v) => setQty(i.id, v)} />
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {list.length === 0 && <p className="rounded-2xl bg-surface p-6 text-center text-sm text-slate-500">No product in stock matches “{q}”.</p>}
      {hidden > 0 && <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-slate-400"><PackageX className="size-3.5" /> {hidden} out-of-stock product{hidden === 1 ? "" : "s"} hidden</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
type Line = { item: CatalogueItem; qty: number; discount: number };

function Review({ outlet, lines, calc, totals, maxDiscount, setQty, setDiscount, onClose, onSent, edit }: {
  outlet: Outlet; lines: Line[]; calc: ReturnType<typeof calcLine>[]; totals: ReturnType<typeof orderTotals> & { grand: number }; maxDiscount: number;
  setQty: (id: string, q: number) => void; setDiscount: (id: string, d: number) => void; onClose: () => void;
  onSent: (r: DoneResult) => void; edit?: EditQuote;
}) {
  const [credit, setCredit] = useState<number>(edit?.credit ?? outlet.credit_days);
  const [notes, setNotes] = useState(edit?.notes ?? "");
  const [showDisc, setShowDisc] = useState(lines.some((l) => l.discount > 0));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const uuid = useRef(crypto.randomUUID());
  const credits = [...new Set([...CREDIT, outlet.credit_days])].sort((a, b) => a - b);

  async function send() {
    setError(null);
    if (!lines.length) return setError("Add at least one product.");
    if (lines.some((l) => l.discount > maxDiscount)) return setError(`Discount can be at most ${maxDiscount}%.`);
    const data = {
      clientUuid: uuid.current,
      retailerId: outlet.id,
      creditDays: credit,
      notes,
      lines: lines.map((l) => ({ product_id: l.item.id, qty: l.qty, discount_pct: l.discount })),
    };
    const summary = lines.map((l) => `${l.item.name} × ${l.qty}`);
    setBusy(true);
    if (edit) {
      if (!navigator.onLine) { setBusy(false); return setError("No internet. Changes to a quotation are saved online; try again in a moment."); }
      try {
        const res = await updateQuotation(edit.orderId, { retailerId: outlet.id, creditDays: credit, notes, lines: data.lines });
        setBusy(false);
        if (res.error) return setError(res.error);
        return onSent({ orderId: edit.orderId, orderNo: edit.orderNo, total: res.total ?? totals.grand, offline: false, shop: outlet.shop_name, mobile: outlet.mobile, lines: summary });
      } catch {
        setBusy(false);
        return setError("Network problem. Tap Save again.");
      }
    }
    if (!navigator.onLine) {
      addToOutbox({ id: uuid.current, kind: "order", data, shop: outlet.shop_name, total: totals.grand, at: new Date().toISOString() });
      setBusy(false);
      return onSent({ total: totals.grand, offline: true, shop: outlet.shop_name, mobile: outlet.mobile, lines: summary });
    }
    try {
      const res = await submitQuotation(data);
      setBusy(false);
      if (res.error) return setError(res.error);
      onSent({ orderId: res.orderId, orderNo: res.orderNo, total: res.total ?? totals.grand, offline: false, shop: outlet.shop_name, mobile: outlet.mobile, lines: summary, orders: res.orders });
    } catch {
      // Network dropped while sending: keep it on the phone, it will be sent later.
      addToOutbox({ id: uuid.current, kind: "order", data, shop: outlet.shop_name, total: totals.grand, at: new Date().toISOString() });
      setBusy(false);
      onSent({ total: totals.grand, offline: true, shop: outlet.shop_name, mobile: outlet.mobile, lines: summary });
    }
  }

  return (
    <Sheet
      title={edit ? "Save quotation" : "Review order"}
      onClose={onClose}
      footer={
        <>
          {error && <p className="mb-2 rounded-xl bg-red-50 p-2.5 text-sm text-red-800">{error}</p>}
          <button disabled={busy || !lines.length} onClick={send} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl hero-blue text-lg font-bold text-white shadow-lg active:scale-[0.99] disabled:opacity-60">
            <Send className="size-5" /> {busy ? (edit ? "Saving…" : "Sending…") : `${edit ? "Save changes" : "Send quotation"} · ${inr(totals.grand, { decimals: false })}`}
          </button>
          <p className="mt-2 text-center text-xs text-slate-500">{edit ? "The quotation is updated. You can make the invoice on the next screen." : "Saved as a quotation. On the next screen you can make the invoice yourself, or leave it for the office."}</p>
        </>
      }
    >
      <p className="mb-3 text-sm text-slate-500">Step 3 of 3 · <span className="font-semibold text-slate-800">{outlet.shop_name}</span></p>
      <ul className="divide-y divide-slate-100 rounded-2xl ring-1 ring-slate-200">
        {lines.map((l, idx) => (
          <li key={l.item.id} className="p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm leading-snug font-semibold">{l.item.name}</div>
                <div className="tabular text-xs text-slate-500">{inr(l.item.price)} × {l.qty}{l.discount ? ` − ${l.discount}%` : ""}</div>
              </div>
              <div className="tabular text-right font-semibold">{inr(calc[idx].total)}</div>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <Stepper value={l.qty} max={Math.max(l.item.available, l.qty)} onChange={(v) => setQty(l.item.id, v)} />
              {showDisc && (
                <label className="flex items-center gap-1 text-xs text-slate-500">
                  Disc.
                  <input type="number" inputMode="decimal" min={0} max={maxDiscount} step="0.5" value={l.discount || ""} onChange={(e) => setDiscount(l.item.id, Math.max(0, Number(e.target.value) || 0))}
                    className={cn("tabular h-10 w-16 rounded-xl border px-2 text-center text-sm", l.discount > maxDiscount ? "border-red-400 bg-red-50" : "border-slate-300")} />%
                </label>
              )}
              <button onClick={() => setQty(l.item.id, 0)} className="ml-auto grid size-10 place-items-center rounded-xl text-slate-400 active:bg-red-50 active:text-red-600" aria-label="Remove"><Trash2 className="size-5" /></button>
            </div>
          </li>
        ))}
      </ul>
      {!showDisc && maxDiscount > 0 && <button onClick={() => setShowDisc(true)} className="mt-2 text-sm font-medium text-sky-700">+ Give discount (max {maxDiscount}%)</button>}

      <div className="mt-4">
        <div className="mb-1.5 text-sm font-medium text-slate-700">Payment terms</div>
        <div className="grid grid-cols-4 gap-2">
          {credits.map((d) => (
            <button key={d} onClick={() => setCredit(d)} className={cn("h-11 rounded-xl text-sm font-semibold", credit === d ? "bg-primary text-on-fill" : "bg-surface ring-1 ring-slate-300")}>
              {d === 0 ? "Cash" : `${d} days`}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-4">
        <div className="mb-1.5 text-sm font-medium text-slate-700">Note for office <span className="font-normal text-slate-400">(optional)</span></div>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="e.g. Deliver before Saturday" className="w-full rounded-xl border border-slate-300 p-3 text-base outline-none focus:border-primary" />
      </div>

      <dl className="tabular mt-4 space-y-1 rounded-2xl bg-slate-50 p-3 text-sm">
        <div className="flex justify-between"><dt className="text-slate-500">Value before GST</dt><dd>{inr(totals.taxable)}</dd></div>
        {totals.discount > 0 && <div className="flex justify-between text-emerald-700"><dt>Discount given</dt><dd>− {inr(totals.discount)}</dd></div>}
        <div className="flex justify-between"><dt className="text-slate-500">GST</dt><dd>{inr(totals.tax)}</dd></div>
        <div className="flex justify-between border-t border-slate-200 pt-1 text-base font-bold"><dt>Total</dt><dd>{inr(totals.grand, { decimals: false })}</dd></div>
      </dl>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
function Done({ result, onNew, onHome, companyName }: { result: DoneResult; onNew: () => void; onHome: () => void; companyName?: string }) {
  const text = `Order from ${result.shop}${result.orderNo ? ` (${result.orderNo})` : ""}:\n${result.lines.map((l) => `• ${l}`).join("\n")}\nTotal ${inr(result.total, { decimals: false })} incl. GST${companyName ? `\n— ${companyName}` : ""}`;
  return (
    <div className="pt-6 text-center">
      <m.span
        initial={{ scale: 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={spring.snappy}
        className={cn("mx-auto grid size-24 place-items-center rounded-full", result.offline ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700")}
      >
        {result.offline ? <CloudOff className="size-12" /> : <SuccessCheck className="size-16" />}
      </m.span>
      <h1 className="mt-5 text-2xl font-bold">{result.offline ? "Saved on phone" : "Quotation saved!"}</h1>
      <p className="mt-1 text-slate-600">{result.shop} · <span className="tabular font-semibold">{inr(result.total, { decimals: false })}</span></p>
      {result.orderNo && <p className="mt-1 font-mono text-sm text-slate-500">{result.orderNo}</p>}
      <p className="mx-auto mt-3 max-w-xs text-sm text-slate-500">
        {result.offline ? "No internet right now. It will be sent to the office automatically when you are back online. You can make the invoice from My orders later." : "Everything right? Make the invoice now, or send the quotation to the shop first."}
      </p>
      <div className="mx-auto mt-6 grid max-w-sm gap-3">
        {result.orders && result.orders.length > 1 ? (
          <>
            <p className="rounded-xl bg-sky-50 px-3 py-2 text-sm text-sky-900">One quotation per brand ({result.orders.map((o) => o.brand).join(" + ")}), because each brand is billed separately.</p>
            {result.orders.map((o) => (
              <div key={o.orderId} className="space-y-2 rounded-2xl bg-surface p-3 text-left ring-1 ring-slate-200">
                <div className="flex items-center justify-between text-sm"><b>{o.brand}</b><span className="font-mono text-xs text-slate-500">{o.orderNo}</span><span className="tabular font-semibold">{inr(o.total, { decimals: false })}</span></div>
                <InvoiceNow orderId={o.orderId} orderNo={o.orderNo} shop={result.shop} mobile={result.mobile} total={o.total} brand={o.brand} />
                <div className="grid grid-cols-2 gap-2">
                  <Link href={`/m/orders/${o.orderId}/edit`} className="flex h-11 items-center justify-center rounded-xl bg-surface text-sm font-semibold ring-1 ring-slate-300">Edit quotation</Link>
                  <Link href={`/m/orders/${o.orderId}`} className="flex h-11 items-center justify-center rounded-xl bg-surface text-sm font-semibold ring-1 ring-slate-300">Open order</Link>
                </div>
                <ShareQuote orderId={o.orderId} orderNo={o.orderNo} mobile={result.mobile} fallbackText={text} compact />
              </div>
            ))}
          </>
        ) : result.orderId && result.orderNo ? (
          <>
            <InvoiceNow orderId={result.orderId} orderNo={result.orderNo} shop={result.shop} mobile={result.mobile} total={result.total} />
            <Link href={`/m/orders/${result.orderId}/edit`} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-surface font-semibold ring-1 ring-slate-300">Edit quotation</Link>
            <ShareQuote orderId={result.orderId} orderNo={result.orderNo} mobile={result.mobile} fallbackText={text} compact />
          </>
        ) : (
          <a href={result.mobile ? `https://wa.me/91${result.mobile}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener" className="flex h-14 items-center justify-center gap-2 rounded-2xl bg-[#25D366] text-lg font-bold text-on-fill">
            <MessageCircle className="size-5" /> Send order summary on WhatsApp
          </a>
        )}
        <button onClick={onNew} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary font-semibold text-on-fill"><Plus className="size-5" /> Another order</button>
        <button onClick={onHome} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-surface font-semibold ring-1 ring-slate-300"><ArrowLeft className="size-5" /> Home</button>
      </div>
    </div>
  );
}
