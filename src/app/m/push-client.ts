"use client";

import { deletePushSubscription, savePushSubscription } from "./actions";

// Phone notifications in the browser / installed app (Web Push). The phone
// subscribes with the app's public key; the server sends pushes to it.

const VAPID = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

export type PushState = "unsupported" | "no-key" | "denied" | "off" | "on";

export function pushSupported() {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function keyBytes(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration() {
  const existing = await navigator.serviceWorker.getRegistration("/");
  return existing ?? navigator.serviceWorker.register("/sw.js");
}

export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (!VAPID) return "no-key";
  if (Notification.permission === "denied") return "denied";
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    return sub && Notification.permission === "granted" ? "on" : "off";
  } catch {
    return "off";
  }
}

function subJson(sub: PushSubscription) {
  const j = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  return { endpoint: j.endpoint ?? sub.endpoint, p256dh: j.keys?.p256dh ?? "", auth: j.keys?.auth ?? "" };
}

// Ask permission (must be called from a tap), subscribe and tell the server.
export async function enablePush(): Promise<{ ok: boolean; error?: string }> {
  if (!pushSupported()) return { ok: false, error: "This phone's browser cannot show notifications. Open the app in Chrome." };
  if (!VAPID) return { ok: false, error: "Notifications are not set up on the server yet." };
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return { ok: false, error: "Notifications are blocked. Allow them in the phone's settings for this app." };
  try {
    const reg = await registration();
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID) });
    const res = await savePushSubscription(subJson(sub), navigator.userAgent);
    if (res.error) return { ok: false, error: res.error };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error)?.message || "Could not turn on notifications." };
  }
}

export async function disablePush(): Promise<void> {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await deletePushSubscription(sub.endpoint).catch(() => undefined);
  await sub.unsubscribe().catch(() => undefined);
}

// Already allowed on this phone: make sure the server has this phone's current
// subscription for whoever is signed in now (a phone can change hands).
export async function refreshPush(): Promise<void> {
  if (!pushSupported() || !VAPID || Notification.permission !== "granted") return;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    if (!reg) return;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID) });
    await savePushSubscription(subJson(sub), navigator.userAgent);
  } catch {
    /* tried again next time the app opens */
  }
}

// A short name for this phone, shown on the other phone's "signed in elsewhere" question.
export function deviceLabel(): string {
  if (typeof navigator === "undefined") return "Phone";
  const ua = navigator.userAgent;
  const os = /Android/i.test(ua) ? "Android" : /iPhone|iPad|iPod/i.test(ua) ? "iPhone" : /Windows/i.test(ua) ? "Windows PC" : /Mac OS X/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux PC" : "Device";
  const model = ua.match(/Android [\d.]+; ([^;)]+?)(?: Build|\))/i)?.[1]?.trim();
  const browser = /EdgA?\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "browser";
  const name = model && model !== "K" ? `${model} (${os})` : os;
  return `${name} · ${browser}`.slice(0, 120);
}
