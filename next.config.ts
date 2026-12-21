import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

// What the browser may load, and from where. Everything is our own site, plus
// Supabase (data, documents, sign-in), Cloudinary (photos and logos: shown from
// res.cloudinary.com, uploaded to api.cloudinary.com) and the OpenStreetMap
// tiles of the route map.
// Next.js puts small inline scripts in every page, hence 'unsafe-inline' for
// scripts; there is no 'unsafe-eval' in production.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.supabase.co https://res.cloudinary.com https://*.tile.openstreetmap.org",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.cloudinary.com",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "frame-src 'self' https://*.supabase.co",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  ...(isProd ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  // no other site may show this app inside a frame (clickjacking)
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // camera for the barcode scanner, location for visits; nothing else
  { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=(), payment=(), usb=()" },
  ...(isProd ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

const nextConfig: NextConfig = {
  // Hide the floating "N" dev badge; it sat on top of the sidebar's sign-out button.
  devIndicators: false,
  poweredByHeader: false,
  // PDF rendering runs on the server in Node; keep the library out of the bundle.
  serverExternalPackages: ["@react-pdf/renderer"],
  // pdfkit loads its built-in fonts (Helvetica…) through "#standard-fonts/*"
  // package imports, which the deployment file tracer does not follow: without
  // this, every PDF (invoice, receipt, statement, share) failed on Vercel with
  // "Cannot find module …/standard-fonts/Helvetica.cjs". PDFs are also made by
  // share buttons (server actions) on many pages, hence every route.
  outputFileTracingIncludes: {
    "/**": ["./node_modules/pdfkit/js/standard-fonts/**/*.cjs"],
  },
  experimental: {
    serverActions: { bodySizeLimit: "5mb" }, // Excel imports
    // Going back to a screen seen in the last 30 seconds (Home → Outlets → Home)
    // shows it at once instead of asking the server again over a slow phone
    // connection. Every save (server action) and pull-to-refresh still reloads.
    staleTimes: { dynamic: 30, static: 180 },
  },
  // Packaging moved out of Supply into its own section (21 Dec 2026): old links
  // (bookmarks, notifications, history) still land on the right page.
  async redirects() {
    return [
      { source: "/supply/packing", destination: "/packaging/packing", permanent: false },
      { source: "/supply/packing/:path*", destination: "/packaging/packing/:path*", permanent: false },
      { source: "/supply/packaging", destination: "/packaging", permanent: false },
      { source: "/supply/packaging/:path*", destination: "/packaging/:path*", permanent: false },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // the service worker must always be fetched fresh, or phones keep old code
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
    ];
  },
};

export default nextConfig;
