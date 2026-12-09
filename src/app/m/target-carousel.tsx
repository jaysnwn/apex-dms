"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as m from "motion/react-m";
import { ChevronRight, Flame, IndianRupee, MapPin, ShoppingBag, Target, Trophy } from "lucide-react";
import { cn } from "@/components/ui";
import { inr } from "@/lib/format";
import { ease, spring } from "@/lib/motion";
import { usePrefs } from "@/components/prefs-provider";
import { ConfettiBurst } from "@/components/anim/confetti-burst";
import type { PeriodFigures, Progress } from "./data";

// The salesman's targets on Home: Today / This week / This month, side by side.
// Swipe (or tap a tab) to move between them. A bar that has not reached its
// target keeps a light running along it and a "₹ to go" chip that breathes;
// once both are hit the card glows, the trophy bounces and confetti flies once.

type Slide = { key: "day" | "week" | "month"; label: string; tab: string; f: PeriodFigures; idTag: string };

export function TargetCarousel({ p, firstName }: { p: Progress; firstName: string }) {
  const slides: Slide[] = [
    { key: "day", label: "Today", tab: "Today", f: p.daily, idTag: p.day },
    { key: "week", label: "This week", tab: "Week", f: p.weekly, idTag: p.week_start },
    { key: "month", label: monthName(p.period_start), tab: "Month", f: p.monthly, idTag: p.period_start },
  ];
  const track = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);

  // Which slide is in view while swiping.
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const onScroll = () => {
      const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
      setActive((a) => (a === i ? a : Math.max(0, Math.min(slides.length - 1, i))));
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [slides.length]);

  function go(i: number) {
    const el = track.current;
    if (!el) return;
    el.scrollTo({ left: i * el.clientWidth, behavior: "smooth" });
    setActive(i);
  }

  return (
    <section className="relative overflow-hidden rounded-3xl hero-blue text-white shadow-lg" aria-roledescription="carousel" aria-label="My targets">
      <div className="flex items-center justify-between gap-2 px-4 pt-4">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-white/90"><Target className="size-4" /> My targets</span>
        <div role="tablist" className="relative grid grid-cols-3 rounded-full bg-white/12 p-0.5 text-xs font-semibold">
          {slides.map((s, i) => (
            <button key={s.key} role="tab" aria-selected={active === i} onClick={() => go(i)} className={cn("relative z-10 min-h-9 rounded-full px-3 transition-colors", active === i ? "text-blue-800" : "text-white/85")}>
              {active === i && <m.span layoutId="target-tab" className="absolute inset-0 -z-10 rounded-full bg-white" transition={spring.snappy} />}
              {s.tab}
            </button>
          ))}
        </div>
      </div>

      <div ref={track} className="no-scrollbar snap-x-mandatory flex overflow-x-auto overscroll-x-contain">
        {slides.map((s, i) => (
          <div key={s.key} className="snap-start-always w-full shrink-0" aria-hidden={active !== i} role="group" aria-label={s.label}>
            <SlideBody s={s} p={p} firstName={firstName} visible={active === i} />
          </div>
        ))}
      </div>

      <div className="flex justify-center gap-1.5 pb-3" aria-hidden>
        {slides.map((s, i) => (
          <span key={s.key} className={cn("h-1.5 rounded-full transition-all duration-300", active === i ? "w-5 bg-white" : "w-1.5 bg-white/40")} />
        ))}
      </div>
    </section>
  );
}

function SlideBody({ s, p, firstName, visible }: { s: Slide; p: Progress; firstName: string; visible: boolean }) {
  const f = s.f;
  const hasSalesT = f.sales_target > 0;
  const hasCollT = f.collection_target > 0;
  const salesHit = hasSalesT && f.sales >= f.sales_target;
  const collHit = hasCollT && f.collection >= f.collection_target;
  const allHit = (hasSalesT || hasCollT) && (!hasSalesT || salesHit) && (!hasCollT || collHit);
  const noTarget = !hasSalesT && !hasCollT;

  return (
    <div className={cn("relative mx-4 my-3 rounded-2xl p-4 glass-tint", allHit && "target-glow")}>
      {allHit && visible && <ConfettiBurst id={`target-${s.key}-${s.idTag}`} />}
      <div className="mb-3 flex items-center justify-between">
        <span className="text-base font-bold">{s.label}</span>
        {allHit ? (
          <span className="flex items-center gap-1 rounded-full bg-emerald-400/25 px-2.5 py-1 text-xs font-bold text-white">
            <Trophy className="target-bounce size-4 text-amber-300" /> Target hit!
          </span>
        ) : s.key === "month" && p.working_days_left > 0 ? (
          <span className="rounded-full bg-white/15 px-2.5 py-1 text-xs text-white/90">{p.working_days_left} working day{p.working_days_left === 1 ? "" : "s"} left</span>
        ) : s.key === "day" && p.daily.visits_planned > 0 ? (
          <Link href="/m/route" className="flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs text-white/90"><MapPin className="size-3.5" /> {p.daily.visits_done}/{p.daily.visits_planned} visits</Link>
        ) : null}
      </div>

      <div className="space-y-3.5">
        <Bar icon={ShoppingBag} label="Sales" value={f.sales} target={f.sales_target} visible={visible} />
        <Bar icon={IndianRupee} label="Collection" value={f.collection} target={f.collection_target} visible={visible} />
      </div>

      <Motivation s={s} p={p} firstName={firstName} allHit={allHit} noTarget={noTarget} salesHit={salesHit} collHit={collHit} />
    </div>
  );
}

function Bar({ icon: Icon, label, value, target, visible }: { icon: typeof Target; label: string; value: number; target: number; visible: boolean }) {
  const { reduced } = usePrefs();
  const pct = target > 0 ? (value / target) * 100 : 0;
  const hit = target > 0 && value >= target;
  const fill = Math.max(target > 0 ? 0.04 : 0, Math.min(1, pct / 100));
  const color = hit ? "bg-emerald-300" : pct >= 70 ? "bg-sky-200" : pct >= 35 ? "bg-amber-200" : "bg-orange-300";
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium text-white/90"><Icon className="size-4" /> {label}</span>
        <span className="tabular text-sm">
          <b className="text-lg">{inr(value, { decimals: false })}</b>
          {target > 0 && <span className="text-white/75"> / {inr(target, { decimals: false })}</span>}
        </span>
      </div>
      {target > 0 ? (
        <div className="flex items-center gap-2">
          <div className={cn("relative h-3 flex-1 overflow-hidden rounded-full bg-white/18", !hit && !reduced && "target-run")}>
            <m.div
              className={cn("absolute inset-y-0 left-0 w-full origin-left rounded-full", color)}
              initial={{ scaleX: reduced ? fill : 0 }}
              animate={{ scaleX: visible || reduced ? fill : 0 }}
              transition={{ duration: 0.9, ease: ease.out, delay: 0.1 }}
            />
          </div>
          <span className={cn("tabular w-12 text-right text-xs font-bold", hit ? "text-emerald-200" : "text-white")}>{Math.floor(pct)}%</span>
        </div>
      ) : (
        <p className="text-xs text-white/70">No target set</p>
      )}
    </div>
  );
}

function Motivation({ s, p, firstName, allHit, noTarget, salesHit, collHit }: {
  s: Slide; p: Progress; firstName: string; allHit: boolean; noTarget: boolean; salesHit: boolean; collHit: boolean;
}) {
  const f = s.f;
  if (noTarget) {
    return <p className="mt-3 text-xs text-white/75">No target set for this period yet. Every sale still counts for your incentive.</p>;
  }
  if (allHit) {
    const over = f.sales_target > 0 ? f.sales - f.sales_target : 0;
    return (
      <p className="mt-3 rounded-xl bg-emerald-400/20 px-3 py-2 text-sm font-semibold">
        {s.key === "day" ? `Superb, ${firstName || "champ"}! Today's target is done.` : s.key === "week" ? "Week target smashed! Keep the streak going." : "Month target achieved. Brilliant work!"}
        {over > 0 && <span className="block text-xs font-normal text-white/85">{inr(over, { decimals: false })} above target. Every extra rupee adds up.</span>}
      </p>
    );
  }
  const salesLeft = Math.max(0, f.sales_target - f.sales);
  const collLeft = Math.max(0, f.collection_target - f.collection);
  const pct = f.sales_target > 0 ? (f.sales / f.sales_target) * 100 : f.collection_target > 0 ? (f.collection / f.collection_target) * 100 : 0;
  const days = s.key === "month" ? Math.max(1, p.working_days_left) : s.key === "week" ? Math.max(1, Math.min(6, p.working_days_left)) : 1;
  const mood = pct >= 80 ? "So close! 🚀" : pct >= 50 ? "Halfway there 🔥" : pct > 0 ? "Good start, keep going 💪" : "Let's open the account today 💪";
  const parts = [
    !salesHit && salesLeft > 0 ? `${inr(salesLeft, { decimals: false })} sales` : null,
    !collHit && collLeft > 0 ? `${inr(collLeft, { decimals: false })} collection` : null,
  ].filter(Boolean);
  return (
    <div className="target-breathe mt-3 flex items-center gap-2 rounded-xl bg-white/12 px-3 py-2">
      <Flame className={cn("size-5 shrink-0", pct >= 50 ? "text-orange-300" : "text-amber-200")} />
      <span className="min-w-0 flex-1 text-sm leading-snug">
        <b>{mood}</b>
        <span className="block text-xs text-white/85">
          {parts.join(" + ")} to go{s.key !== "day" ? ` · about ${inr((salesLeft || collLeft) / days, { decimals: false })} a day` : ""}
        </span>
      </span>
      {!salesHit && salesLeft > 0 && (
        <Link href="/m/order" className="flex shrink-0 items-center rounded-lg bg-white px-2.5 py-1.5 text-xs font-bold text-blue-800">Order <ChevronRight className="target-nudge size-3.5" /></Link>
      )}
    </div>
  );
}

function monthName(start: string) {
  return new Date(start + "T00:00:00Z").toLocaleDateString("en-IN", { month: "long", timeZone: "UTC" });
}
