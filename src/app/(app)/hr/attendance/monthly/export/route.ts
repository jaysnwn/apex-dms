import ExcelJS from "exceljs";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { monthLabel, monthParam } from "@/lib/incentive";
import { hoursText, officeMonth } from "@/lib/office-days";

export const dynamic = "force-dynamic";

// The monthly check-in sheet as Excel (0073).
export async function GET(req: Request) {
  await requireRole("super_admin", "manager");
  const today = todayIST();
  const month = monthParam(new URL(req.url).searchParams.get("month") ?? undefined, today);
  const rows = await officeMonth(await createClient(), month, today);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Check-ins");
  ws.addRow([`Office check-ins · ${monthLabel(month)}`]).font = { bold: true, size: 13 };
  ws.addRow([]);
  const head = ws.addRow(["Person", "Role", "Days present", "Late", "Hours", "Hours (decimal)", "Avg. check-in", "Not checked out", "Field starts", "Out outside office", "Shops", "Km"]);
  head.font = { bold: true };
  for (const r of rows) {
    ws.addRow([r.name, r.role === "manager" ? "Manager" : "Salesman", r.present, r.late, hoursText(r.minutes), Math.round((r.minutes / 60) * 100) / 100,
      r.avgIn, r.notOut, r.fieldStarts, r.outside, r.shops, r.km]);
  }
  ws.columns.forEach((c, i) => { c.width = i === 0 ? 26 : 15; });
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return new Response(buf, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="check-ins-${month.slice(0, 7)}.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  });
}
