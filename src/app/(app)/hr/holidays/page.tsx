import Link from "next/link";
import type { Metadata } from "next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { fyEnd, fyLabel, fyParam, fyStart, shiftFy } from "@/lib/hr";
import { hrAccess } from "../access";
import { HolidayEditor } from "./holiday-editor";

export const metadata: Metadata = { title: "Holidays" };

export default async function HolidaysPage({ searchParams }: { searchParams: Promise<{ fy?: string }> }) {
  const { profile } = await requireRole();
  const { admin } = hrAccess(profile.role);
  const today = todayIST();
  const fy = fyParam((await searchParams).fy, today);
  const supabase = await createClient();
  const { data } = await supabase.from("hr_holidays").select("id, holiday_date, name").gte("holiday_date", fyStart(fy)).lte("holiday_date", fyEnd(fy)).order("holiday_date");
  return (
    <>
      <div className="mb-4 flex items-center gap-2">
        <Link href={`/hr/holidays?fy=${shiftFy(fy, -1)}`} className="grid size-9 place-items-center rounded-lg border border-slate-300 bg-surface hover:bg-slate-50" aria-label="Previous year"><ChevronLeft className="size-4" /></Link>
        <span className="min-w-32 text-center text-lg font-semibold">{fyLabel(fy)}</span>
        <Link href={`/hr/holidays?fy=${shiftFy(fy, 1)}`} className="grid size-9 place-items-center rounded-lg border border-slate-300 bg-surface hover:bg-slate-50" aria-label="Next year"><ChevronRight className="size-4" /></Link>
      </div>
      <HolidayEditor fy={fy} holidays={(data ?? []) as { id: string; holiday_date: string; name: string }[]} canEdit={admin} today={today} />
    </>
  );
}
