import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { renderPdf, type PdfKind } from "@/pdf/render";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KINDS: PdfKind[] = ["invoice", "credit-note", "receipt", "statement", "town-statement", "route-statement", "territory-statement", "picking", "purchase-order", "quotation", "delivery-note", "replacement", "gst-month"];

// A territory statement of a few hundred shops takes a few seconds to draw.
export const maxDuration = 60;

// GET /api/pdf/invoice/<id>  (add ?download=1 to download instead of view)
export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const session = await getSession();
  if (!session?.profile?.is_active) return new NextResponse("Sign in required", { status: 401 });
  const { kind, id } = await params;
  if (!KINDS.includes(kind as PdfKind)) return new NextResponse("Unknown document", { status: 404 });

  // The CA reads no tables himself (0046). The database says whether this one
  // document is a GST document he may see; if so it is drawn with the server's
  // own access, limited to his business.
  let pdf;
  if (session.profile.role === "ca") {
    const { data: ok } = await (await createClient()).rpc("ca_document_ok", { p_kind: kind, p_id: id });
    if (ok !== true || !session.tenant) return new NextResponse("Not found", { status: 404 });
    pdf = await renderPdf(kind as PdfKind, id, new URLSearchParams(), { db: createAdminClient() as unknown as Awaited<ReturnType<typeof createClient>>, tenantId: session.tenant.id });
  } else {
    pdf = await renderPdf(kind as PdfKind, id, request.nextUrl.searchParams);
  }
  if (!pdf) return new NextResponse("Not found", { status: 404 });

  const disposition = request.nextUrl.searchParams.get("download") ? "attachment" : "inline";
  return new NextResponse(new Uint8Array(pdf.buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${disposition}; filename="${pdf.filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
