import { NextResponse } from "next/server";
import { flushPush } from "@/lib/push";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// "Send the phone notifications that are waiting" (0072). The database calls
// this (pg_net) right after it saves notifications, so a push reaches the phone
// within seconds even when nobody has the app open (the 8 pm summary, a check-in
// while the office is closed). It takes nothing and says nothing: it only sends
// what is already waiting, each once, to the person it is for. So it needs no
// sign-in, and calling it from outside can do no more than send pushes a little
// earlier than the next heartbeat would.
export async function POST() {
  const r = await flushPush().catch(() => ({ sent: 0, claimed: 0 }));
  return NextResponse.json({ ok: true, sent: r.sent }, { headers: { "Cache-Control": "no-store" } });
}
