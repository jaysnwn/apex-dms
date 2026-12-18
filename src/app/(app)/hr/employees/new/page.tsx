import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { EmployeeForm } from "../employee-form";
import { freeLogins } from "../data";

export const metadata: Metadata = { title: "Add employee" };

export default async function NewEmployeePage() {
  await requireRole("super_admin", "manager");
  const supabase = await createClient();
  const logins = await freeLogins(supabase);
  return (
    <>
      <p className="mb-4 text-sm text-text-2">After saving, the Super Administrator enters the salary on the employee&apos;s page.</p>
      <EmployeeForm logins={logins} today={todayIST()} />
    </>
  );
}
