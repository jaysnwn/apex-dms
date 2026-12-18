import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CalendarCheck, CalendarDays, ClipboardCheck, HandCoins, IdCard, UsersRound, Wallet } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { inrCompact } from "@/lib/format";
import { monthLabel } from "@/lib/incentive";
import { SectionBoxes, type Box } from "@/components/section-boxes";
import { hrAccess } from "./access";

export const metadata: Metadata = { title: "HR" };

// The start page of HR: one box per HR page. Inside each page the same boxes show
// as tabs. Someone who does not run HR goes straight to his own leave and pay.
export default async function HrHome() {
  const { profile } = await requireRole();
  const { admin, payroll } = hrAccess(profile.role);
  if (!admin) redirect("/hr/me");
  const supabase = await createClient();
  const today = todayIST();
  const thisMonth = today.slice(0, 8) + "01";
  const [staff, waiting, onLeave, run, advances] = await Promise.all([
    supabase.from("hr_employees").select("id", { count: "exact", head: true }).or(`exit_date.is.null,exit_date.gte.${today}`),
    supabase.from("hr_leaves").select("id", { count: "exact", head: true }).eq("status", "pending"),
    supabase.from("hr_leaves").select("id", { count: "exact", head: true }).eq("status", "approved").lte("from_date", today).gte("to_date", today),
    payroll ? supabase.from("hr_payroll_runs").select("month, status").order("month", { ascending: false }).limit(1).maybeSingle() : Promise.resolve({ data: null }),
    payroll ? supabase.from("hr_advance_list").select("outstanding").gt("outstanding", 0) : Promise.resolve({ data: [] as { outstanding: number }[] }),
  ]);
  const owed = (advances.data ?? []).reduce((t, a) => t + Number(a.outstanding), 0);
  const last = run.data as { month: string; status: string } | null;

  const boxes: Box[] = [
    { href: "/hr/employees", label: "Employees", icon: UsersRound, primary: (staff.count ?? 0) === 0,
      line: (staff.count ?? 0) === 0 ? "Add your team first: joining date, weekly off and salary." : `${staff.count} working now.` },
    { href: "/hr/leave", label: "Leave", icon: CalendarCheck, count: waiting.count ?? 0,
      line: (waiting.count ?? 0) > 0 ? `${waiting.count} waiting for approval${onLeave.count ? ` · ${onLeave.count} on leave today` : ""}.` : onLeave.count ? `${onLeave.count} on leave today.` : "Nothing waiting. Nobody on leave today." },
    { href: "/hr/attendance", label: "Attendance", icon: ClipboardCheck, line: "Mark absences and half days; every other working day counts as present." },
    { href: "/hr/holidays", label: "Holidays", icon: CalendarDays, line: "The holiday list for the year; holidays are paid and are not leave." },
  ];
  if (payroll) {
    boxes.push({ href: "/hr/payroll", label: "Payroll", icon: Wallet,
      line: last ? `${monthLabel(last.month)}: ${last.status === "draft" ? "draft, not approved yet" : last.status === "approved" ? "approved, still to pay" : "paid"}.` : `Prepare ${monthLabel(thisMonth)}'s salaries once the month is over.` });
    boxes.push({ href: "/hr/advances", label: "Advances", icon: HandCoins,
      line: owed > 0 ? `${inrCompact(owed)} still to recover from salaries.` : "No salary advance outstanding." });
  }
  boxes.push({ href: "/hr/me", label: "My leave & pay", icon: IdCard, line: "Your own leave balance, requests and payslips." });
  return <SectionBoxes boxes={boxes} />;
}
