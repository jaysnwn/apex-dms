import type { Metadata } from "next";
import { CalendarPlus } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { fyEnd, fyLabel, fyOf, fyStart, type LeaveRow } from "@/lib/hr";
import { Chip, LinkButton } from "@/components/chip";
import { LeaveTable } from "../leave-parts";
import { LEAVE_COLS, withNames } from "../data";

export const metadata: Metadata = { title: "Leave" };

const VIEWS = { pending: "Waiting", today: "On leave today", upcoming: "Coming up", all: "This year" } as const;
type View = keyof typeof VIEWS;

export default async function LeavePage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  await requireRole("super_admin", "manager");
  const v = (await searchParams).view;
  const view: View = v && v in VIEWS ? (v as View) : "pending";
  const today = todayIST();
  const fy = fyOf(today);
  const supabase = await createClient();
  let q = supabase.from("hr_leaves").select(LEAVE_COLS);
  if (view === "pending") q = q.eq("status", "pending").order("from_date");
  else if (view === "today") q = q.eq("status", "approved").lte("from_date", today).gte("to_date", today).order("from_date");
  else if (view === "upcoming") q = q.eq("status", "approved").gt("from_date", today).order("from_date");
  else q = q.gte("from_date", fyStart(fy)).lte("from_date", fyEnd(fy)).order("from_date", { ascending: false });
  const { data } = await q.limit(500);
  const rows = await withNames(supabase, (data ?? []) as LeaveRow[]);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(Object.keys(VIEWS) as View[]).map((k) => <Chip key={k} href={`/hr/leave?view=${k}`} active={view === k}>{k === "all" ? fyLabel(fy) : VIEWS[k]}</Chip>)}
        </div>
        <LinkButton href="/hr/leave/new" variant="primary"><CalendarPlus className="size-4" aria-hidden /> Enter leave</LinkButton>
      </div>
      <LeaveTable rows={rows} mode="admin" showEmployee
        empty={view === "pending" ? "Nothing waiting for approval." : view === "today" ? "Nobody is on leave today." : view === "upcoming" ? "No approved leave coming up." : "No leave this year yet."} />
    </>
  );
}
