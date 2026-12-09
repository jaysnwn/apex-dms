"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { cn, pressable } from "@/components/ui";
import { backTarget, nameTitle, visit, type TrailEntry } from "@/lib/back-nav";

// The Back button at the start of the top bar, on every screen but the home screen.
// Where it goes is decided in src/lib/back-nav.ts. The trail lives in this tab only.
const KEY = "dms_back_trail";
const read = (): TrailEntry[] => {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((e): e is TrailEntry => typeof e?.path === "string" && typeof e?.href === "string") : [];
  } catch {
    return [];
  }
};
const write = (t: TrailEntry[]) => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(t));
  } catch {}
};
// "Invoices · DMS" -> "Invoices". A title without the " · " is the app's default,
// shown before a page has set its own, and names nothing.
const pageTitle = () => (document.title.includes(" · ") ? document.title.replace(/\s·\s[^·]+$/, "").trim() : "");

type Props = {
  home: string;
  // Names for screens not yet seen in this tab (menu labels), by path.
  names?: Record<string, string>;
  // "bar": icon and the word Back (office app); "icon": a round 44 px icon (salesman app).
  look?: "bar" | "icon";
  className?: string;
};

export function BackButton({ home, names = {}, look = "bar", className }: Props) {
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();
  const [trail, setTrail] = useState<TrailEntry[]>([]);

  useEffect(() => {
    const q = search.toString();
    const next = visit(read(), pathname, q ? `${pathname}?${q}` : pathname);
    write(next);
    setTrail(next);
    // The page sets its title once its data is in, which can take a while on a slow
    // line. Wait for the title to change from the last screen's, so a screen is
    // never named after the one before it (two screens with one name: after 4 s).
    const before = document.title;
    const started = Date.now();
    const t = setInterval(() => {
      const waited = Date.now() - started;
      if (document.title === before && waited < 4000) return;
      clearInterval(t);
      const title = pageTitle();
      if (!title) return;
      const named = nameTitle(read(), pathname, title);
      write(named);
      setTrail(named);
    }, 250);
    return () => clearInterval(t);
  }, [pathname, search]);

  const target = backTarget(trail, pathname, home);
  if (!target) return null;
  const name = target.title || names[target.href.split("?")[0]];
  const label = name ? `Back to ${name}` : "Back";

  function go() {
    if (!target) return;
    write(trail.slice(0, target.keep));
    router.push(target.href);
  }

  return (
    <button
      type="button"
      onClick={go}
      aria-label={label}
      title={label}
      className={cn(
        "flex shrink-0 items-center justify-center gap-1.5 rounded-full text-text-2 hover:bg-sunken hover:text-text",
        pressable,
        look === "bar" ? "h-10 min-w-10 sm:pr-3.5 sm:pl-2.5" : "size-11 -ml-1.5",
        className
      )}
    >
      <ArrowLeft className={look === "bar" ? "size-[18px]" : "size-5"} aria-hidden />
      {look === "bar" && <span className="hidden text-sm font-medium sm:inline">Back</span>}
    </button>
  );
}
