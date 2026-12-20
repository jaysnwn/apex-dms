import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { removeMedia } from "@/lib/media";
import { flushPush } from "@/lib/push";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Daily jobs for the salesman app (vercel.json → crons, India time):
//   ?kind=morning  09:00  today's plan: shops on the route, sales and collection to make
//   ?kind=evening  17:30  what is still left to hit today's target
// Vercel calls this with "Authorization: Bearer <CRON_SECRET>"; nobody else can.
// Each business is run on its own (the database fences every run to one business).
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "not allowed" }, { status: 401 });
  }
  const kind = request.nextUrl.searchParams.get("kind");
  if (kind !== "morning" && kind !== "evening") return NextResponse.json({ error: "kind must be morning or evening" }, { status: 400 });

  const admin = createAdminClient();
  const { data: tenants, error } = await admin.from("tenants").select("id").in("status", ["trial", "active"]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const runs: { tenant: string; notified?: number; error?: string }[] = [];
  for (const t of tenants ?? []) {
    const { data, error: e } = await admin.rpc("scheduled_notifications", { p_tenant: t.id as string, p_kind: kind });
    runs.push(e ? { tenant: t.id as string, error: e.message } : { tenant: t.id as string, notified: data as number });
  }
  const push = await flushPush();
  // once a day: office check-in selfies older than a week leave Cloudinary (0073)
  const selfies = kind === "evening" ? await removeOldSelfies(admin) : undefined;
  return NextResponse.json({ kind, runs, push, selfies });
}

async function removeOldSelfies(admin: ReturnType<typeof createAdminClient>): Promise<number> {
  const { data } = await admin.rpc("office_old_selfies", { p_limit: 300 });
  const rows = (data ?? []) as { id: string; checkin_selfie: string | null; checkout_selfie: string | null }[];
  if (!rows.length) return 0;
  const { data: kept } = await admin.from("hr_employees").select("photo_path").not("photo_path", "is", null);
  const keep = new Set((kept ?? []).map((k) => k.photo_path as string));
  for (const r of rows) {
    for (const p of [r.checkin_selfie, r.checkout_selfie]) if (p && !keep.has(p)) await removeMedia("attendance-selfies", p);
  }
  const { data: n } = await admin.rpc("office_selfies_removed", { p_ids: rows.map((r) => r.id) });
  return (n as number) ?? 0;
}
