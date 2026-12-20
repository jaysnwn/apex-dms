import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { hrAccess } from "./access";
import { HrHeader } from "./hr-header";

export default async function HrLayout({ children }: { children: React.ReactNode }) {
  const { profile } = await requireRole();
  const { admin, payroll } = hrAccess(profile.role);
  const supabase = await createClient();
  const [waiting, fieldWaiting] = admin
    ? await Promise.all([
        supabase.from("hr_leaves").select("id", { count: "exact", head: true }).eq("status", "pending"),
        supabase.from("office_days").select("id", { count: "exact", head: true }).eq("status", "pending"),
      ])
    : [{ count: 0 }, { count: 0 }];
  return (
    <>
      <HrHeader
        admin={admin}
        items={[
          ...(admin ? [
            { href: "/hr/employees", label: "Employees" },
            { href: "/hr/leave", label: "Leave", count: waiting.count ?? 0 },
            { href: "/hr/attendance/days", label: "Office check-ins", count: fieldWaiting.count ?? 0 },
            { href: "/hr/attendance", label: "Attendance" },
            { href: "/hr/holidays", label: "Holidays" },
          ] : []),
          ...(payroll ? [{ href: "/hr/payroll", label: "Payroll" }, { href: "/hr/advances", label: "Advances" }] : []),
          { href: "/hr/me", label: "My leave & pay" },
        ]}
      />
      {children}
    </>
  );
}
