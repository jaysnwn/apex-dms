import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { build, gstWorkbook, gstr1Json, loadGstMonth, parseMonth } from "@/lib/gst-returns";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/gst/2026-11/xlsx   → the month's GST workbook (sales, credit notes, HSN, documents, purchases)
// GET /api/gst/2026-11/json   → the GSTR-1 file for Prepare offline → Upload on the GST portal
export async function GET(_request: NextRequest, { params }: { params: Promise<{ month: string; format: string }> }) {
  const session = await getSession();
  const p = session?.profile;
  // The workbook and the GSTR-1 file carry purchases: for the CA and the office, not Billing.
  if (!p?.is_active || !["ca", "super_admin", "manager"].includes(p.role)) return new NextResponse("Not allowed", { status: 403 });
  const { month, format } = await params;
  const period = parseMonth(month);
  if (!period || (format !== "xlsx" && format !== "json")) return new NextResponse("Not found", { status: 404 });

  const data = await loadGstMonth(period.month);
  if (!data) return new NextResponse("Not found", { status: 404 });
  const b = build(data);
  const gstin = data.company?.gstin ?? "GST";

  if (format === "json") {
    const body = JSON.stringify(gstr1Json(data, b));
    return new NextResponse(body, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="GSTR1_${gstin}_${period.month}.json"`,
        "Cache-Control": "private, no-store",
      },
    });
  }
  const buffer = await gstWorkbook(data, b, period.month);
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="GST_${gstin}_${period.month}.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  });
}
