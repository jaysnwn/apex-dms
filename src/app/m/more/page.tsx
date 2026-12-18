import Link from "next/link";
import type { Metadata } from "next";
import { Bell, CalendarCheck, ChevronRight, ClipboardList, Map as MapIcon, HandCoins, KeyRound, LogOut, Monitor, Receipt, Route as RouteIcon, Smartphone, Sparkles, Store } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { ROLE_LABELS } from "@/lib/roles";
import { Avatar } from "../ui";
import { SignOutButton } from "@/components/sign-out-button";

export const metadata: Metadata = { title: "More" };

export default async function MorePage() {
  const { user, profile } = await requireRole("salesman", "manager", "super_admin");
  const items = [
    { href: "/m/incentive", label: "My incentive", icon: Sparkles, tone: "bg-sunken text-text-2" },
    { href: "/m/collections", label: "My collections", icon: HandCoins, tone: "bg-sunken text-text-2" },
    { href: "/m/orders", label: "My orders", icon: ClipboardList, tone: "bg-sunken text-text-2" },
    { href: "/m/route", label: "Today's route", icon: RouteIcon, tone: "bg-sunken text-text-2" },
    { href: "/m/routes", label: "My routes", icon: MapIcon, tone: "bg-sunken text-text-2" },
    { href: "/m/outlets", label: "All outlets", icon: Store, tone: "bg-sunken text-text-2" },
    { href: "/m/collect", label: "Collect payment", icon: HandCoins, tone: "bg-sunken text-text-2" },
    { href: "/m/notifications", label: "Notifications", icon: Bell, tone: "bg-sunken text-text-2" },
    { href: "/m/expenses", label: "Expenses", icon: Receipt, tone: "bg-sunken text-text-2" },
    { href: "/m/leave", label: "Leave & salary", icon: CalendarCheck, tone: "bg-sunken text-text-2" },
    { href: "/account", label: "Account & display", icon: KeyRound, tone: "bg-sunken text-text-2" },
  ];
  return (
    <div className="space-y-4">
      <section className="flex items-center gap-4 rounded-3xl bg-surface p-5 shadow-sm ring-1 ring-slate-200/70">
        <Avatar name={profile.full_name || "?"} size={64} />
        <div className="min-w-0">
          <div className="truncate text-xl font-bold">{profile.full_name}</div>
          <div className="text-sm text-slate-500">{ROLE_LABELS[profile.role]}</div>
          <div className="truncate text-xs text-slate-400">{user.email}</div>
        </div>
      </section>
      <ul className="overflow-hidden rounded-2xl bg-surface shadow-sm ring-1 ring-slate-200/70">
        {items.map((i) => (
          <li key={i.href} className="border-b border-slate-100 last:border-0">
            <Link href={i.href} className="flex items-center gap-3 px-4 py-3.5 active:bg-slate-50">
              <span className={`grid size-10 place-items-center rounded-xl ${i.tone}`}><i.icon className="size-5" /></span>
              <span className="flex-1 font-medium">{i.label}</span>
              <ChevronRight className="size-5 text-slate-300" />
            </Link>
          </li>
        ))}
        {profile.role !== "salesman" && (
          <li><Link href="/dashboard" className="flex items-center gap-3 px-4 py-3.5 active:bg-slate-50"><span className="grid size-10 place-items-center rounded-xl bg-primary text-on-fill"><Monitor className="size-5" /></span><span className="flex-1 font-medium">Back to office app</span><ChevronRight className="size-5 text-slate-300" /></Link></li>
        )}
      </ul>
      <section className="rounded-2xl bg-sky-50 p-4 text-sm text-sky-900">
        <div className="mb-1 flex items-center gap-2 font-semibold"><Smartphone className="size-4" /> Put the app on your home screen</div>
        Android (Chrome): tap ⋮ → <b>Add to Home screen</b>. iPhone (Safari): tap Share → <b>Add to Home Screen</b>. It then opens like a normal app and works with weak network.
      </section>
      <SignOutButton className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-surface font-semibold text-red-600 ring-1 ring-red-200 active:bg-red-50"><LogOut className="size-5" /> Sign out</SignOutButton>
      <p className="text-center text-xs text-slate-400">DMS · salesman app</p>
    </div>
  );
}
