// A business's own app address (Jay, 12 Dec 2026: CONQRETE CORP on
// dms.conqrete.co.in, installable on a PC as its own app with its own icon).
//
// On such an address the browser only ever works in that business: signed-out
// visits go to its own sign-in page, and a signed-in browser without a business
// chosen opens that one. The database still checks membership on every request;
// the address is a convenience, never a permission. Safe for the middleware
// (no server-only imports).

export type HostApp = {
  slug: string;       // the business's slug (/login/<slug>, /o/<slug>)
  name: string;       // installed app name
  shortName: string;  // under the icon
  iconBase: string;   // /icons/<iconBase>-192.png, -512.png, -maskable-512.png, -180.png
};

const CONQRETE: HostApp = { slug: "conqrete", name: "CONQRETE DMS", shortName: "CONQRETE", iconBase: "conqrete" };

const HOSTS: Record<string, HostApp> = {
  "dms.conqrete.co.in": CONQRETE,
};

// Every other address is the shared one, which today is Apex's app (Jay, 15 Dec
// 2026: Apex's logo on the sign-in page and the app icon). Only the look: who
// may sign in there, and the installed app's identity, are unchanged. When the
// shared address becomes the DMS's own, change it here (the neutral icon is
// still in /icons/icon-*.png).
export const SHARED_LOOK = {
  iconBase: "apex",
  logo: "/brand/apex-logo.svg",            // dark letters, for light backgrounds
  logoWhite: "/brand/apex-logo-white.svg", // white letters, for blue and dark backgrounds
  logoAlt: "Apex Trading Co.",
};

// Staging: the stable preview address of this feature's branch opens CONQRETE
// CORP too, so it can be tested before the domain exists.
const PREVIEW_PREFIXES: [string, HostApp][] = [["apex-dms-git-feature-conqrete-app-", CONQRETE]];

export function hostApp(host: string | null | undefined): HostApp | null {
  const h = (host ?? "").toLowerCase().split(":")[0];
  if (!h) return null;
  if (HOSTS[h]) return HOSTS[h];
  for (const [prefix, app] of PREVIEW_PREFIXES) if (h.startsWith(prefix) && h.endsWith(".vercel.app")) return app;
  return null;
}
