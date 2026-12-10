import "server-only";

import webpush from "web-push";
import { createAdminClient } from "@/lib/supabase/admin";

// Phone notifications (Web Push).
//
// The database writes every notification (triggers in 0049: target hit, expense
// approved, collection verified, order invoiced…). This sends the ones not
// pushed yet to the phones of the person they are for, and marks them pushed.
// It runs after the actions that cause notifications, when a phone asks for its
// notification count, and from the daily jobs, so a push goes out within about
// a minute even when nobody presses anything.
//
// Keys: NEXT_PUBLIC_VAPID_PUBLIC_KEY (also used by the phone to subscribe),
// VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto: or https: contact). Without them
// nothing is pushed and the notifications still show inside the app.

const PUBLIC = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
const PRIVATE = process.env.VAPID_PRIVATE_KEY ?? "";
const SUBJECT = process.env.VAPID_SUBJECT || "mailto:support@example.com";

// Only notifications this fresh are pushed; older ones stay in the app's list.
const FRESH_MS = 30 * 60 * 1000;
// A phone whose subscription fails this many times in a row is forgotten.
const MAX_FAILURES = 5;

let configured = false;
export function pushConfigured() {
  if (!PUBLIC || !PRIVATE) return false;
  if (!configured) {
    webpush.setVapidDetails(SUBJECT, PUBLIC, PRIVATE);
    configured = true;
  }
  return true;
}

type Row = { id: string; tenant_id: string; user_id: string; title: string; body: string | null; url: string | null; tone: string; kind: string };
type Sub = { id: string; endpoint: string; p256dh: string; auth: string; failures: number; user_id: string; tenant_id: string };

// Sends what is waiting. Safe to call often and from several places at once:
// a notification is claimed (pushed_at set) before it is sent, so it goes out once.
export async function flushPush(): Promise<{ sent: number; claimed: number }> {
  if (!pushConfigured()) return { sent: 0, claimed: 0 };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { sent: 0, claimed: 0 };
  }
  const since = new Date(Date.now() - FRESH_MS).toISOString();
  const { data: claimed, error } = await admin
    .from("notifications")
    .update({ pushed_at: new Date().toISOString() })
    .is("pushed_at", null)
    .gte("created_at", since)
    .select("id, tenant_id, user_id, title, body, url, tone, kind");
  if (error || !claimed?.length) return { sent: 0, claimed: 0 };
  const rows = claimed as Row[];

  const users = [...new Set(rows.map((r) => r.user_id))];
  const { data: subsData } = await admin.from("push_subscriptions").select("id, endpoint, p256dh, auth, failures, user_id, tenant_id").in("user_id", users);
  const subs = (subsData ?? []) as Sub[];
  if (!subs.length) return { sent: 0, claimed: rows.length };

  // unread count per person, for the app icon badge
  const unread = new Map<string, number>();
  await Promise.all(users.map(async (u) => {
    const { count } = await admin.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", u).is("read_at", null);
    unread.set(u, count ?? 0);
  }));

  let sent = 0;
  const ok: string[] = [];
  const failed: Sub[] = [];
  const gone: string[] = [];
  await Promise.all(rows.flatMap((n) =>
    subs.filter((s) => s.user_id === n.user_id && s.tenant_id === n.tenant_id).map(async (s) => {
      const payload = JSON.stringify({ id: n.id, title: n.title, body: n.body ?? "", url: n.url ?? "/m", tone: n.tone, kind: n.kind, badge: unread.get(n.user_id) ?? 0 });
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 6 * 3600, urgency: n.tone === "celebrate" || n.tone === "danger" ? "high" : "normal" });
        sent++;
        ok.push(s.id);
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) gone.push(s.id); // the phone unsubscribed or the app was removed
        else failed.push(s);
      }
    })
  ));

  if (gone.length) await admin.from("push_subscriptions").delete().in("id", gone);
  if (ok.length) await admin.from("push_subscriptions").update({ last_ok_at: new Date().toISOString(), failures: 0 }).in("id", [...new Set(ok)]);
  for (const s of failed) {
    if (s.failures + 1 >= MAX_FAILURES) await admin.from("push_subscriptions").delete().eq("id", s.id);
    else await admin.from("push_subscriptions").update({ failures: s.failures + 1 }).eq("id", s.id);
  }
  return { sent, claimed: rows.length };
}

// For server actions: send after the response, never slowing the screen down.
export async function flushPushLater() {
  if (!pushConfigured()) return;
  try {
    const { after } = await import("next/server");
    after(() => flushPush().catch(() => undefined));
  } catch {
    // outside a request (scripts): nothing to do
  }
}
