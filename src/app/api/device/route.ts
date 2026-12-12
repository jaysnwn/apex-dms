import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { KEEP_COOKIE } from "@/lib/tenant-shared";
import { keepCookieOptions, type DeviceState } from "@/lib/device";

export const dynamic = "force-dynamic";

// The office app (every role, the CA included) asks this when it opens, when it
// comes back to the front and once a minute: is this still the login's device in
// use (one device at a time, 0056)? The salesman app asks /api/m/pulse, which
// also brings its notifications. A plain GET, so it never waits behind a save.
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session?.profile?.is_active || !session.tenant) return NextResponse.json({ error: "signed out" }, { status: 401 });
  const label = (request.nextUrl.searchParams.get("device") ?? "").slice(0, 120);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("device_check", { p_label: label });
  // a check that fails never locks anyone out
  const device: DeviceState = error || !data ? { status: "ok" } : (data as DeviceState);
  const res = NextResponse.json({ device }, { headers: { "Cache-Control": "private, no-store" } });
  // The device in use stays signed in until the person signs out.
  if (device.status === "ok" && request.cookies.get(KEEP_COOKIE)?.value !== session.user.id) {
    res.cookies.set(KEEP_COOKIE, session.user.id, keepCookieOptions);
  }
  return res;
}
