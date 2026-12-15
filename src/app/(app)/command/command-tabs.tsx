"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { cn } from "@/components/ui";

// The Command Center's sections. Switching keeps the chosen period.
export function CommandTabs({ supplyChain }: { supplyChain: boolean }) {
  const pathname = usePathname();
  const sp = useSearchParams();
  const q = sp.toString();
  const items = [
    { href: "/command", label: "Sales & Collections" },
    ...(supplyChain ? [{ href: "/command/supply", label: "Supply chain" }] : []),
    { href: "/command/business", label: "Money & stock" },
  ];
  return (
    <nav aria-label="Command Center sections" className="relative -mx-4 mb-6 border-b border-line px-4 sm:mx-0 sm:px-0">
      <ul className="no-scrollbar flex gap-1 overflow-x-auto">
        {items.map((t) => {
          const active = pathname === t.href;
          return (
            <li key={t.href} className="relative">
              <Link
                href={q ? `${t.href}?${q}` : t.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-11 items-center rounded-t-md px-3 text-sm font-medium whitespace-nowrap transition-colors duration-[160ms]",
                  active ? "text-text" : "text-text-2 hover:text-text"
                )}
              >
                {t.label}
              </Link>
              {active && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" aria-hidden />}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
