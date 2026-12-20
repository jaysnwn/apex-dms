"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import { toast } from "sonner";
import type { Note } from "@/lib/field-pulse";
import { OFFICE_BEAT, OFFICE_PULSE, type OfficePulse } from "./device-guard";
import { cn } from "./ui";

const SEEN_KEY = "dms_office_seen_notes";

// The bell in the top bar (0072): unread count from the office heartbeat, and a
// pop-up for each notification that arrives while the app is open (a push that
// arrives while the app is in front is shown here instead of by the phone).
export function NotificationBell() {
  const router = useRouter();
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    const onPulse = (e: Event) => {
      const p = (e as CustomEvent<OfficePulse>).detail;
      setUnread(p.unread);
      setBadge(p.unread);
      showNew(p.latest, (url) => router.push(url));
    };
    const onRead = () => { setUnread(0); setBadge(0); };
    window.addEventListener(OFFICE_PULSE, onPulse);
    window.addEventListener("dms-notes-read", onRead);
    return () => { window.removeEventListener(OFFICE_PULSE, onPulse); window.removeEventListener("dms-notes-read", onRead); };
  }, [router]);

  // back from the notifications page: ask for the fresh count at once
  const prev = useRef(pathname);
  useEffect(() => {
    if (prev.current === "/notifications" && pathname !== "/notifications") window.dispatchEvent(new Event(OFFICE_BEAT));
    prev.current = pathname;
  }, [pathname]);

  const label = unread > 0 ? `Notifications, ${unread} new` : "Notifications";
  return (
    <Link
      href="/notifications"
      aria-label={label}
      title={label}
      className={cn("relative grid size-10 shrink-0 place-items-center rounded-full text-text-2 transition-colors hover:bg-sunken hover:text-text",
        pathname === "/notifications" && "bg-sunken text-text")}
    >
      <Bell className="size-[18px]" aria-hidden />
      {unread > 0 && (
        <span className="absolute top-1 right-1 grid h-4 min-w-4 place-items-center rounded-full bg-red-600 px-1 text-[10px] leading-none font-semibold text-white tabular-nums">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}

function setBadge(n: number) {
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  try {
    if (n > 0) void nav.setAppBadge?.(n);
    else void nav.clearAppBadge?.();
  } catch { /* not supported */ }
}

// A pop-up for each notification that arrived since the app last looked (once each).
function showNew(latest: Note[], go: (url: string) => void) {
  let seen: string[] = [];
  try { seen = JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? "[]"); } catch { seen = []; }
  const first = seen.length === 0 && !sessionStorage.getItem(SEEN_KEY);
  const fresh = latest.filter((n) => !seen.includes(n.id));
  try { sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seen, ...fresh.map((n) => n.id)].slice(-50))); } catch { /* private mode */ }
  // On opening the app the bell shows what is waiting; pop-ups are for what arrives while it is open.
  if (first) return;
  for (const n of fresh.slice(0, 2).reverse()) {
    const opts = { description: n.body ?? undefined, duration: n.tone === "celebrate" ? 8000 : 5000, action: n.url ? { label: "Open", onClick: () => go(n.url!) } : undefined };
    if (n.tone === "celebrate" || n.tone === "success") toast.success(n.title, opts);
    else if (n.tone === "danger") toast.error(n.title, opts);
    else if (n.tone === "warning") toast.warning(n.title, opts);
    else toast(n.title, opts);
  }
}
