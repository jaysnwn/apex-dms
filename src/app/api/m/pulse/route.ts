import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { flushPushLater } from "@/lib/push";
import { KEEP_COOKIE } from "@/lib/tenant-shared";
import type { DeviceState, Note, Pulse } from "@/lib/field-pulse";

export const dynamic = "force-dynamic";

// The salesman app asks this when it opens, when it comes back to the front and
// once a minute: is this still the phone in use (one phone at a time), and how
// many notifications are unread. A plain GET, so it never waits behind a save.
// It also sends any phone pushes still waiting.
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session?.profile?.is_active || !session.tenant) return NextResponse.json({ error: "signed out" }, { status: 401 });
  const label = (request.nextUrl.searchParams.get("device") ?? "").slice(0, 120);
  const supabase = await createClient();
  const [dev, unread, latest] = await Promise.all([
    supabase.rpc("device_check", { p_label: label }),
    supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null),
    supabase.from("notifications").select("id, kind, title, body, url, tone, created_at, read_at").is("read_at", null).order("created_at", { ascending: false }).limit(3),
  ]);
  // a check that fails never locks anyone out
  const device: DeviceState = dev.error || !dev.data ? { status: "ok" } : (dev.data as DeviceState);
  const body: Pulse = { device, unread: unread.count ?? 0, latest: (latest.data ?? []) as Note[] };
  const res = NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  // A salesman's phone in use stays signed in until he signs out.
  if (device.status === "ok" && session.profile.role === "salesman" && request.cookies.get(KEEP_COOKIE)?.value !== session.user.id) {
    res.cookies.set(KEEP_COOKIE, session.user.id, { path: "/", sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 400 });
  }
  await flushPushLater();
  return res;
}
