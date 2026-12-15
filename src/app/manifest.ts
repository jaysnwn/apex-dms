import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { hostApp, SHARED_LOOK } from "@/lib/app-hosts";

// The installable app. On a business's own address (dms.conqrete.co.in) it is
// that business's app, with its own name and icon, so it installs beside the
// DMS as a separate app.
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const app = hostApp((await headers()).get("host"));
  if (app) {
    return {
      id: `/?app=${app.slug}`,
      name: app.name,
      short_name: app.shortName,
      description: `${app.name} \u2014 billing, stock and collections`,
      start_url: "/dashboard",
      display: "standalone",
      background_color: "#f5f6f8",
      theme_color: "#F5F6F8",
      icons: [
        { src: `/icons/${app.iconBase}-192.png`, sizes: "192x192", type: "image/png" },
        { src: `/icons/${app.iconBase}-512.png`, sizes: "512x512", type: "image/png" },
        { src: `/icons/${app.iconBase}-maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    };
  }
  return {
    name: "DMS",
    short_name: "DMS",
    description: "Distribution Management System",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#f5f6f8",
    theme_color: "#F5F6F8",
    icons: [
      { src: `/icons/${SHARED_LOOK.iconBase}-192.png`, sizes: "192x192", type: "image/png" },
      { src: `/icons/${SHARED_LOOK.iconBase}-512.png`, sizes: "512x512", type: "image/png" },
      { src: `/icons/${SHARED_LOOK.iconBase}-maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
