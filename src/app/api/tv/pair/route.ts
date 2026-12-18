import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/env";
import { allowAttempt, clientIp, TOO_MANY } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

// Setting up the office TV from the TV itself (/tv.html).
//
// A Super Admin or Manager signs in on the TV with their own DMS login, in a
// sign-in the TV never keeps. The TV sends that sign-in's token here. This makes
// (or reuses) the business's TV screen and its own TV-only login, which is a
// member of no business and can read only the TV's summary (0070), and returns
// a session for that TV login. The TV keeps only that. The person's own
// sign-in on their phone or PC is not touched.
//
// Setting it up again (a new TV, or a TV that was reset) gives the TV login a
// new password, so only the newest TV set up stays able to refresh its sign-in.

const ADMIN_ROLES = new Set(["super_admin", "manager"]);
const TV_DOMAIN = "tv.dms.internal";
const no = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== request.headers.get("host")) return no("Not allowed.", 403);
  if (!(await allowAttempt(`tv-pair:${await clientIp()}`, 10, 900))) return no(TOO_MANY, 429);

  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return no("Sign in first.", 401);
  let body: { tenantId?: unknown } = {};
  try {
    body = await request.json();
  } catch {
    /* no body: fine */
  }
  const wanted = typeof body.tenantId === "string" ? body.tenantId : null;

  const admin = createAdminClient();
  const { data: who, error: whoErr } = await admin.auth.getUser(token);
  if (whoErr || !who.user) return no("That sign-in has expired. Sign in again.", 401);

  // Businesses where this login is an active Super Admin or Manager.
  const { data: rows, error: memErr } = await admin
    .from("tenant_members")
    .select("tenant_id, role, is_active, tenants(display_name, status)")
    .eq("user_id", who.user.id)
    .eq("is_active", true);
  if (memErr) return no("Could not check your login. Try again.", 500);
  const { data: profile } = await admin.from("profiles").select("is_active").eq("id", who.user.id).maybeSingle();
  if (!profile?.is_active) return no("This login is switched off.", 403);
  const businesses = (rows ?? [])
    .filter((r) => ADMIN_ROLES.has(r.role as string))
    .map((r) => {
      const t = r.tenants as unknown as { display_name: string; status: string } | null;
      return { id: r.tenant_id as string, name: t?.display_name ?? "Business", status: t?.status };
    })
    .filter((b) => b.status === "active" || b.status === "trial");
  if (businesses.length === 0) return no("Only a Super Admin or Manager can set up the TV.", 403);

  const business = wanted ? businesses.find((b) => b.id === wanted) : businesses.length === 1 ? businesses[0] : undefined;
  if (wanted && !business) return no("You cannot set up a TV for that business.", 403);
  if (!business) {
    return NextResponse.json(
      { choose: businesses.map(({ id, name }) => ({ id, name })) },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  // The business's TV screen: the oldest active one, or a new one.
  const { data: screens, error: scrErr } = await admin
    .from("tv_screens")
    .select("id, user_id, name")
    .eq("tenant_id", business.id)
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1);
  if (scrErr) return no("Could not read the TV screen. Try again.", 500);
  let screen = screens?.[0];
  if (!screen) {
    const { data: made, error: mkErr } = await admin
      .from("tv_screens")
      .insert({ tenant_id: business.id, name: "Office TV" })
      .select("id, user_id, name")
      .single();
    if (mkErr || !made) return no("Could not make the TV screen. Try again.", 500);
    screen = made;
  }

  // The TV's own login: made once, a fresh password every time a TV is set up.
  const password = randomBytes(24).toString("base64url");
  const email = `tv-${screen.id}@${TV_DOMAIN}`;
  let tvUserId = screen.user_id as string | null;
  if (tvUserId) {
    const { error } = await admin.auth.admin.updateUserById(tvUserId, { password });
    if (error) tvUserId = null; // the login was deleted: make a new one
  }
  if (!tvUserId) {
    const { data: made, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Office TV" },
    });
    if (error || !made.user) return no("Could not make the TV login. Try again.", 500);
    tvUserId = made.user.id;
  }

  // A TV login is never a member of a business (0070).
  const { count } = await admin
    .from("tenant_members")
    .select("user_id", { count: "exact", head: true })
    .eq("user_id", tvUserId);
  if (count) return no("The TV login is also a member of a business. Ask for it to be checked.", 409);
  await admin.from("profiles").update({ is_active: false, full_name: "Office TV" }).eq("id", tvUserId);
  if (screen.user_id !== tvUserId) {
    const { error } = await admin.from("tv_screens").update({ user_id: tvUserId }).eq("id", screen.id);
    if (error) return no("Could not link the TV login. Try again.", 500);
  }

  // Sign the TV login in here and hand the TV only its session.
  const tv = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: signed, error: signErr } = await tv.auth.signInWithPassword({
    email: (await admin.auth.admin.getUserById(tvUserId)).data.user?.email ?? email,
    password,
  });
  if (signErr || !signed.session) return no("Could not sign the TV in. Try again.", 500);

  return NextResponse.json(
    {
      business: business.name,
      screen: screen.name,
      access_token: signed.session.access_token,
      refresh_token: signed.session.refresh_token,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
