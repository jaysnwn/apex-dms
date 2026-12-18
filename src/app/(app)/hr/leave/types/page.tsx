import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { leaveTypes } from "../../data";
import { LeaveTypeEditor } from "./type-editor";

export const metadata: Metadata = { title: "Leave types" };

export default async function LeaveTypesPage() {
  await requireRole("super_admin", "manager");
  const supabase = await createClient();
  const [types, { data: used }] = await Promise.all([leaveTypes(supabase, false), supabase.from("hr_leaves").select("leave_type_id").limit(10000)]);
  const counts: Record<string, number> = {};
  for (const u of used ?? []) counts[u.leave_type_id as string] = (counts[u.leave_type_id as string] ?? 0) + 1;
  return (
    <>
      <PageHeader title="Leave types" description="The leave year is the financial year (April–March). Someone who joins during the year gets a share by months. Disable a type instead of deleting it." />
      <LeaveTypeEditor types={types} counts={counts} />
    </>
  );
}
