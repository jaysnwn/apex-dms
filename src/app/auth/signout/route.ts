import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { clearTenantCookies } from "@/lib/tenant-switch";

// Signs this browser out. ?reason=device: this phone was signed out because the
// same login was taken over on another phone (or by the office); the sign-in
// page says so.
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  // Free the "phone in use" slot of a salesman, so his next sign-in is not asked
  // about this phone. Never let it stop the sign-out.
  try {
    await supabase.rpc("device_sign_out");
  } catch {
    /* signing out matters more */
  }
  const reason = request.nextUrl.searchParams.get("reason");
  // A phone pushed out by another phone signs out only itself: signing out
  // "everywhere" with its still-valid token would sign out the new phone too.
  await supabase.auth.signOut(reason === "device" ? { scope: "local" } : undefined);
  const to = new URL(reason === "device" ? "/login?error=device" : "/login", request.url);
  // The next person on this device starts without a business chosen.
  return clearTenantCookies(NextResponse.redirect(to, { status: 303 }));
}
