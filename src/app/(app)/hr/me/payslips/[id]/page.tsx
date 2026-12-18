import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { monthLabel } from "@/lib/incentive";
import { PageHeader } from "@/components/ui";
import { PayslipView, type PayslipData, type PayslipLine } from "../../../payslip-view";
import { PrintPageButton } from "../../../print-page-button";

export const metadata: Metadata = { title: "My payslip" };

// His own payslip (the database shows it only once the month is approved).
export default async function MyPayslipPage({ params }: { params: Promise<{ id: string }> }) {
  const { tenant } = await requireRole();
  const { id } = await params;
  const supabase = await createClient();
  const { data: me } = await supabase.rpc("hr_my_employee_id");
  const { data: slip } = await supabase.from("hr_payslips").select("*").eq("id", id).eq("employee_id", (me as string) ?? "").maybeSingle();
  if (!slip) notFound();
  const [{ data: lines }, { data: e }, { data: co }] = await Promise.all([
    supabase.from("hr_payslip_lines").select("id, kind, label, amount, source, edited").eq("payslip_id", id).order("sort_order").order("created_at"),
    supabase.from("hr_employees").select("full_name, emp_code, designation, join_date").eq("id", slip.employee_id).single(),
    supabase.from("company_settings").select("legal_name").maybeSingle(),
  ]);
  if (!e) notFound();
  return (
    <>
      <PageHeader title={`Payslip · ${monthLabel(slip.month)}`} actions={<PrintPageButton />} />
      <PayslipView slip={slip as unknown as PayslipData} lines={(lines ?? []) as PayslipLine[]} employee={e} company={co?.legal_name ?? tenant.display_name ?? ""} />
    </>
  );
}
