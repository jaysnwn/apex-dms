import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isTvLogin } from "@/lib/tv";

export const dynamic = "force-dynamic";

// The office TV page (/tv.html) signs in on the DMS's own sign-in page. It asks
// here for that sign-in's current access token, to read its summary and hear its
// live channel. The session itself stays in this browser's DMS cookies, kept
// fresh by the middleware, so the page never holds a password or refresh token.
// Only a TV login gets a token; any other login gets 403.
export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) return NextResponse.json({ error: "signed out" }, { status: 401, headers });
  if (!(await isTvLogin(supabase))) return NextResponse.json({ error: "not a TV login" }, { status: 403, headers });
  const { data } = await supabase.auth.getSession();
  const session = data.session;
  if (!session) return NextResponse.json({ error: "signed out" }, { status: 401, headers });
  return NextResponse.json({ access_token: session.access_token, expires_at: session.expires_at ?? 0 }, { headers });
}
