import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { monthLabel } from "@/lib/incentive";
import { Alert, PageHeader } from "@/components/ui";
import { PAYSLIP_LINE_COLS, PayslipView, type PayslipData, type PayslipLine } from "../../../payslip-view";
import { PrintPageButton } from "../../../print-page-button";
import { PayButton } from "../../payroll-buttons";
import { PayslipEditor } from "./payslip-editor";

export const metadata: Metadata = { title: "Payslip" };

export default async function PayslipPage({ params }: { params: Promise<{ month: string; employee: string }> }) {
  const { tenant } = await requireRole("super_admin");
  const { month: m, employee } = await params;
  if (!/^\d{4}-\d{2}$/.test(m)) notFound();
  const month = `${m}-01`;
  const supabase = await createClient();
  // A draft month is worked out again on opening, so the payslip is always current.
  const { data: before } = await supabase.from("hr_payroll_runs").select("status").eq("month", month).maybeSingle();
  if (before?.status === "draft") await supabase.rpc("payroll_calculate", { p_month: month });
  const [{ data: run }, { data: e }, { data: co }] = await Promise.all([
    supabase.from("hr_payroll_runs").select("id, status").eq("month", month).maybeSingle(),
    supabase.from("hr_employees").select("full_name, emp_code, designation, join_date, pay_mode").eq("id", employee).maybeSingle(),
    supabase.from("company_settings").select("legal_name").maybeSingle(),
  ]);
  if (!e) notFound();
  const { data: slip } = run ? await supabase.from("hr_payslips").select("*").eq("run_id", run.id).eq("employee_id", employee).maybeSingle() : { data: null };
  if (!slip) {
    return (<><PageHeader title={`${e.full_name} · ${monthLabel(month)}`} /><Alert tone="amber">No payslip for this month. Prepare the payroll first (HR → Payroll).</Alert></>);
  }
  const { data: lines } = await supabase.from("hr_payslip_lines").select(PAYSLIP_LINE_COLS).eq("payslip_id", slip.id).order("sort_order").order("created_at");
  const draft = run?.status === "draft";
  return (
    <>
      <PageHeader title={`${e.full_name} · ${monthLabel(month)}`} description={draft ? "Draft: recalculated whenever the payroll is." : undefined}
        actions={<>
          {!draft && !slip.paid_at && Number(slip.net_pay) > 0 && <PayButton payslipId={slip.id} name={e.full_name} amount={Number(slip.net_pay)} mode={e.pay_mode} today={todayIST()} month={month} />}
          <PrintPageButton />
        </>} />
      <PayslipView slip={slip as unknown as PayslipData} lines={(lines ?? []) as PayslipLine[]} employee={e} company={co?.legal_name ?? tenant.display_name ?? ""} draft={draft}
        editor={draft ? <PayslipEditor payslipId={slip.id} lines={(lines ?? []) as PayslipLine[]} /> : undefined} />
    </>
  );
}
