// One device at a time (0049 salesmen, 0056 everyone). Shared by server and
// browser code. No secrets here.

// Where a sign-in stands, as device_check returns it.
//   ok        this is the login's device in use
//   other     the login is in use on another device: ask before taking over
//   replaced  this sign-in was ended by another device or by the office
export type DeviceInUse = { id: string; device: string | null; last_seen: string | null; since: string | null };
export type DeviceState = {
  status: "ok" | "other" | "replaced"; device?: string | null; last_seen?: string | null; reason?: string | null;
  // 0074: a Super Admin may use two devices; at the limit he picks which one to log out
  limit?: number; devices?: DeviceInUse[];
};

// The device in use stays signed in until the person signs out: this cookie
// (KEEP_COOKIE, set once device_check says "ok") turns the idle sign-out off.
export const keepCookieOptions = {
  path: "/",
  sameSite: "lax" as const,
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  maxAge: 60 * 60 * 24 * 400,
};

// A short name for this device, shown on the other device's "signed in elsewhere" question.
export function deviceLabel(): string {
  if (typeof navigator === "undefined") return "Device";
  const ua = navigator.userAgent;
  const os = /Android/i.test(ua) ? "Android" : /iPhone|iPad|iPod/i.test(ua) ? "iPhone" : /Windows/i.test(ua) ? "Windows PC" : /Mac OS X/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux PC" : "Device";
  const model = ua.match(/Android [\d.]+; ([^;)]+?)(?: Build|\))/i)?.[1]?.trim();
  const browser = /EdgA?\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "browser";
  const name = model && model !== "K" ? `${model} (${os})` : os;
  return `${name} · ${browser}`.slice(0, 120);
}

// "last active 5 min ago", for the takeover question.
export function lastActive(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ago = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return ago < 1 ? "just now" : ago < 60 ? `${ago} min ago` : ago < 48 * 60 ? `${Math.round(ago / 60)} h ago` : `${Math.round(ago / 1440)} days ago`;
}

// Browser only: sign this device out with a real form post (the sign-out route
// clears the session cookies and the business choice). reason "device": it was
// taken over by another device or signed out by the office; it signs out only
// itself, and the sign-in page says why.
export function postSignOut(reason?: "device") {
  const f = document.createElement("form");
  f.method = "post";
  f.action = reason ? `/auth/signout?reason=${reason}` : "/auth/signout";
  document.body.appendChild(f);
  f.submit();
}
