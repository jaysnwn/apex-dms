import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { IDLE_COOKIE, IDLE_LIMIT_MS, KEEP_COOKIE, OWNER_COOKIE, TENANT_COOKIE, UUID_RE, tenantCookieOptions } from "@/lib/tenant-shared";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./env";
import type { Database } from "./database";
import { REQUEST_START_HEADER } from "@/lib/timing";
import { hostApp } from "@/lib/app-hosts";

// /tv.html is the office TV screen (its files in /tv). Its login signs in on /login like everyone else; the page
// borrows that session through /api/tv/token, which checks it itself.
const PUBLIC_PATHS = ["/login", "/auth", "/d", "/sw.js", "/manifest.webmanifest", "/icons", "/api/cron", "/api/push/flush", "/tv.html", "/tv", "/api/tv"]; // /api/cron checks CRON_SECRET itself, /api/tv the sign-in; /api/push/flush only sends what is already waiting
// Pages that decide or change the business themselves.
const TENANT_PATHS = ["/o", "/select-org"];
// The "last seen" cookie is rewritten at most this often.
const SEEN_EVERY_MS = 5 * 60 * 1000;

const under = (path: string, prefixes: string[]) => prefixes.some((p) => path === p || path.startsWith(p + "/"));

// Refreshes the auth session on every request, sends signed-out users to
// /login, signs out browsers idle for 12 hours, and makes sure a signed-in
// browser has a business chosen.
export async function updateSession(request: NextRequest) {
  // When the request arrived, for the step timings (src/lib/timing.ts).
  request.headers.set(REQUEST_START_HEADER, String(Date.now()));
  let response = NextResponse.next({ request });

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return response;

  const supabase = createServerClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // Verifies the session token (locally when the project signs tokens with
  // asymmetric keys; otherwise via the auth server) and refreshes it if due.
  const t0 = Date.now();
  const { data } = await supabase.auth.getClaims();
  const claimsMs = Date.now() - t0;
  if (claimsMs > 1500 || (process.env.VERCEL_ENV === "preview" && request.method === "POST")) {
    console.log(JSON.stringify({ level: claimsMs > 1500 ? "warning" : "info", timing: "middleware.getClaims", total: claimsMs, method: request.method }));
  }
  const userId = (data?.claims?.sub as string | undefined) ?? null;

  const path = request.nextUrl.pathname;
  const isPublic = under(path, PUBLIC_PATHS);
  // A business's own address (dms.conqrete.co.in): sign-in and business choice go to that business.
  const app = hostApp(request.headers.get("host"));
  const isServerAction = request.method === "POST" && request.headers.has("next-action");

  // Every redirect must carry the cookies set above (a refreshed session),
  // or the browser keeps an expired one and is signed out at random.
  const redirectTo = (url: URL) => {
    const res = NextResponse.redirect(url);
    response.cookies.getAll().forEach((c) => res.cookies.set(c));
    return res;
  };

  if (userId && !isPublic) {
    const seen = Number(request.cookies.get(IDLE_COOKIE)?.value ?? 0);
    const now = Date.now();
    // The login's device in use stays signed in until they sign out (KEEP_COOKIE, every role since 0056).
    const keep = request.cookies.get(KEEP_COOKIE)?.value === userId;
    if (seen && now - seen > IDLE_LIMIT_MS && !keep) {
      // this browser only: the login may be in use on another device right now
      await supabase.auth.signOut({ scope: "local" });
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "?expired=1";
      const res = redirectTo(url);
      for (const name of [TENANT_COOKIE, OWNER_COOKIE, IDLE_COOKIE, KEEP_COOKIE]) res.cookies.set(name, "", { path: "/", maxAge: 0 });
      return res;
    }
    if (!seen || now - seen > SEEN_EVERY_MS) {
      response.cookies.set(IDLE_COOKIE, String(now), {
        path: "/", sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 30,
      });
    }
  }

  // Who is signed in, for keeping data on this device per person.
  const owner = request.cookies.get(OWNER_COOKIE)?.value;
  if (userId && owner !== userId) response.cookies.set(OWNER_COOKIE, userId, tenantCookieOptions);
  if (!userId && owner) response.cookies.set(OWNER_COOKIE, "", { path: "/", maxAge: 0 });
  // Nobody signed in: the next person's 12 hours start at their own sign-in.
  if (!userId && request.cookies.has(IDLE_COOKIE)) response.cookies.set(IDLE_COOKIE, "", { path: "/", maxAge: 0 });

  // Server actions (POST with a Next-Action header) must not be redirected here:
  // the browser would get an HTML page instead of an action result. The action
  // itself calls requireRole(), which redirects in a way Next.js handles.
  if (!userId && !isPublic && !isServerAction) {
    const url = request.nextUrl.clone();
    url.pathname = app ? `/login/${app.slug}` : "/login";
    url.search = path && path !== "/" ? `?next=${encodeURIComponent(path)}` : "";
    return redirectTo(url);
  }

  // On a business's own address, the general sign-in page is that business's.
  if (!userId && app && path === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = `/login/${app.slug}`;
    return redirectTo(url);
  }

  // Signed in already: a business's own sign-in page opens that business. Not for
  // the sign-in form itself (a server action), sent from a tab left open: that got
  // a redirect where it needs an answer ("An unexpected response was received").
  if (userId && !isServerAction && (path === "/login" || path.startsWith("/login/"))) {
    const url = request.nextUrl.clone();
    const slug = path.startsWith("/login/") ? path.slice("/login/".length).split("/")[0] : (app?.slug ?? "");
    url.pathname = slug ? `/o/${slug}` : "/dashboard";
    url.search = "";
    return redirectTo(url);
  }

  // Signed in without a business chosen (e.g. signed in before businesses
  // existed): open the default business once, then come back.
  const chosen = request.cookies.get(TENANT_COOKIE)?.value;
  if (userId && request.method === "GET" && !isPublic && !under(path, TENANT_PATHS) && !(chosen && UUID_RE.test(chosen))) {
    const url = request.nextUrl.clone();
    url.pathname = app ? `/o/${app.slug}` : "/o";
    url.search = `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
    return redirectTo(url);
  }

  return response;
}
