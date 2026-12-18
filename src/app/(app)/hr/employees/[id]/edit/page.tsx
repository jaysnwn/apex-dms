import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { PageHeader } from "@/components/ui";
import type { Employee } from "@/lib/hr";
import { EmployeeForm } from "../../employee-form";
import { freeLogins } from "../../data";

export const metadata: Metadata = { title: "Edit employee" };

export default async function EditEmployeePage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole("super_admin", "manager");
  const { id } = await params;
  const supabase = await createClient();
  const { data: e } = await supabase.from("hr_employees").select("*").eq("id", id).maybeSingle();
  if (!e) notFound();
  const logins = await freeLogins(supabase, e.user_id);
  return (
    <>
      <PageHeader title={`Edit ${e.full_name}`} description="An employee who leaves gets a leaving date; he stays in the history." />
      <EmployeeForm employee={e as unknown as Employee} logins={logins} today={todayIST()} />
    </>
  );
}
