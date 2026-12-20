import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { KEEP_COOKIE } from "@/lib/tenant-shared";
import { keepCookieOptions, type DeviceState } from "@/lib/device";
import { flushPushLater } from "@/lib/push";
import type { Note } from "@/lib/field-pulse";

export const dynamic = "force-dynamic";

// The office app (every role, the CA included) asks this when it opens, when it
// comes back to the front and once a minute: is this still the login's device in
// use (one device at a time, 0056)? Since 0072 it also brings the bell's unread
// count and the newest notifications, and sends any phone pushes still waiting.
// The salesman app asks /api/m/pulse. A plain GET, so it never waits behind a save.
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session?.profile?.is_active || !session.tenant) return NextResponse.json({ error: "signed out" }, { status: 401 });
  const label = (request.nextUrl.searchParams.get("device") ?? "").slice(0, 120);
  const supabase = await createClient();
  const [{ data, error }, unread, latest] = await Promise.all([
    supabase.rpc("device_check", { p_label: label }),
    supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null),
    supabase.from("notifications").select("id, kind, title, body, url, tone, created_at, read_at").is("read_at", null).order("created_at", { ascending: false }).limit(3),
  ]);
  // a check that fails never locks anyone out
  const device: DeviceState = error || !data ? { status: "ok" } : (data as DeviceState);
  const res = NextResponse.json({ device, unread: unread.count ?? 0, latest: (latest.data ?? []) as Note[] }, { headers: { "Cache-Control": "private, no-store" } });
  // The device in use stays signed in until the person signs out.
  if (device.status === "ok" && request.cookies.get(KEEP_COOKIE)?.value !== session.user.id) {
    res.cookies.set(KEEP_COOKIE, session.user.id, keepCookieOptions);
  }
  await flushPushLater();
  return res;
}

// "Log out there, use this device" (0056: every login, office and CA included).
// A plain POST, not a server action: a server action waits in the router's
// queue behind the menu's background preloads (about 20 s on the preview, 14 Dec),
// this goes out at once. Same-origin only.
// The other device's sign-in ends now: it is signed out on its next screen, and
// its refresh token stops working at the auth server. This device then stays
// signed in until the person signs out.
export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== request.headers.get("host")) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }
  const session = await getSession();
  if (!session?.profile?.is_active || !session.tenant) return NextResponse.json({ error: "Signed out. Sign in again." }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { label?: unknown; replace?: unknown };
  const replace = typeof body.replace === "string" && /^[0-9a-f-]{36}$/i.test(body.replace) ? body.replace : undefined;
  const supabase = await createClient();
  const { error } = await supabase.rpc("device_claim", { p_label: String(body.label ?? "").slice(0, 120), p_replace: replace });
  if (error) return NextResponse.json({ error: error.message }, { status: 409 });
  // One device: end the other sign-ins at the auth server too. A Super Admin keeps a
  // second device (0074); the one he logged out signs out on its next screen.
  if (session.profile.role !== "super_admin") await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
  const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  if (request.cookies.get(KEEP_COOKIE)?.value !== session.user.id) res.cookies.set(KEEP_COOKIE, session.user.id, keepCookieOptions);
  return res;
}
