"use client";

import { usePathname } from "next/navigation";
import { CalendarDays, Settings2 } from "lucide-react";
import { Tabs, type TabItem } from "@/components/tabs";
import { LinkButton } from "@/components/chip";

// HR heading and tabs, as Expenses does it: the start page (/hr) shows the heading
// over its boxes; every other page shows the tabs too. An employee's own page and
// the leave types page have their own heading and back link.
export function HrHeader({ items, admin }: { items: TabItem[]; admin: boolean }) {
  const pathname = usePathname();
  if ((/^\/hr\/employees\/[^/]+/.test(pathname) && pathname !== "/hr/employees/new") || pathname.startsWith("/hr/leave/types") || /^\/hr\/payroll\/[^/]+\/[^/]+/.test(pathname) || pathname.startsWith("/hr/me/payslips")) return null;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">HR</h1>
        {admin && (
          <div className="flex gap-2">
            <LinkButton href="/hr/holidays"><CalendarDays className="size-4" aria-hidden /> Holidays</LinkButton>
            <LinkButton href="/hr/leave/types"><Settings2 className="size-4" aria-hidden /> Leave types</LinkButton>
          </div>
        )}
      </div>
      {pathname !== "/hr" && <Tabs items={items} />}
    </>
  );
}
