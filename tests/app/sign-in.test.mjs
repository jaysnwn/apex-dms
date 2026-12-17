// What the middleware does right after a sign-in (src/lib/supabase/middleware.ts).
// After a sign-in Next.js opens the next page by itself, following redirects with
// the same cookies each time. A "last seen" cookie from before the last sign-out
// used to sign the person straight out again, so they had to sign in twice.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { generateKeyPairSync, sign } from "node:crypto";
const require = createRequire(import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://testproject.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const UID = "11111111-1111-4111-8111-111111111111", TENANT = "a9e70000-0000-4000-8000-000000000001";
const now = Math.floor(Date.now() / 1000);
const body = `${b64({ alg: "ES256", kid: "k1", typ: "JWT" })}.${b64({ sub: UID, aud: "authenticated", role: "authenticated", exp: now + 3600, iat: now, iss: "x", session_id: "s" })}`;
const jwt = `${body}.${sign("sha256", Buffer.from(body), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
const session = "base64-" + b64({ access_token: jwt, refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: now + 3600, user: { id: UID } });

const signOuts = [];
globalThis.fetch = async (url) => {
  const u = String(url?.url ?? url);
  if (u.includes("jwks")) return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "ES256", use: "sig", key_ops: ["verify"] }] });
  if (u.includes("/logout")) { signOuts.push(new URL(u).searchParams.get("scope")); return new Response(null, { status: 204 }); }
  throw new Error("unexpected call: " + u);
};
const { NextRequest } = require("next/server");
const { updateSession } = require("./build/middleware.cjs");

const call = (path, cookies, init = {}) => updateSession(new NextRequest("https://app.test" + path, {
  ...init, headers: { ...init.headers, cookie: Object.entries(cookies).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; ") },
}));
const to = (res) => (res.headers.get("location") ? new URL(res.headers.get("location")) : null);
// like Next.js after a sign-in: follows redirects, cookies never change
async function follow(path, cookies) {
  for (let i = 0; i < 20; i++) {
    const loc = to(await call(path, cookies));
    if (!loc) return path;
    path = loc.pathname + loc.search;
  }
  return "goes round in circles";
}
const ok = async (name, fn) => { await fn(); console.log("ok  " + name); };
const signedIn = { "sb-testproject-auth-token": session, dms_tenant: TENANT };
const longAgo = String(Date.now() - 13 * 3600_000);

await ok("signed out, coming back after 13 hours: the old last-seen time is dropped", async () => {
  const res = await call("/login", { dms_seen: longAgo });
  assert.equal(to(res), null);
  assert.equal(res.cookies.get("dms_seen")?.value, "");
});
await ok("the first page after a sign-in opens (the sign-in clears the last-seen time)", async () => {
  assert.equal(await follow("/dashboard", { ...signedIn, dms_seen: "" }), "/dashboard");
  assert.deepEqual(signOuts, []);
});
await ok("a browser idle for 13 hours is still signed out, and only that browser", async () => {
  const res = await call("/dashboard", { ...signedIn, dms_seen: longAgo });
  assert.equal(to(res).pathname + to(res).search, "/login?expired=1");
  assert.deepEqual(signOuts, ["local"]);
});
await ok("the sign-in form sent from an old tab, already signed in, gets an answer, not a redirect", async () => {
  assert.equal(to(await call("/login", signedIn, { method: "POST", headers: { "next-action": "abc" } })), null);
  assert.equal(to(await call("/login", signedIn)).pathname, "/dashboard");
});
