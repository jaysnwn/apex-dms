import { NextResponse, type NextRequest } from "next/server";
import { resolvePrivateLink } from "@/lib/media";

export const dynamic = "force-dynamic";
export const runtime = "nodejs"; // node:crypto checks the link

// Private files (visit photos, expense receipts, delivery proofs, packaging files) are opened
// through links the app signs for one hour (see privateMediaLink). The link is
// only made after the person's own query returned the file, so the link itself
// is the permission, as Supabase's signed links were.
const TYPES: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", pdf: "application/pdf",
};

export async function GET(request: NextRequest) {
  const link = resolvePrivateLink(request.nextUrl.searchParams);
  if (!link) return new NextResponse("This link has expired. Go back and open the file again.", { status: 403 });

  let res: Response;
  try {
    res = await fetch(link.url, { cache: "no-store" });
  } catch {
    return new NextResponse("Could not load the file. Try again.", { status: 502 });
  }
  if (!res.ok || !res.body) return new NextResponse("File not found.", { status: res.status === 404 ? 404 : 502 });

  const ext = /\.([a-z0-9]+)$/i.exec(link.path)?.[1]?.toLowerCase() ?? "";
  // Pictures and PDFs open in the browser; anything else (design files, SVG,
  // ZIP) is only ever downloaded, never shown inside the app.
  const inline = Object.hasOwn(TYPES, ext);
  const maxAge = Math.max(0, Math.min(3600, Math.floor(link.expires - Date.now() / 1000)));
  return new NextResponse(res.body, {
    headers: {
      "Content-Type": inline ? TYPES[ext] : "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${link.path.split("/").pop()}"`,
      "Cache-Control": `private, max-age=${maxAge}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
