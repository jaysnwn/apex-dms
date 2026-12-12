import "server-only";

import { mediaUrl } from "@/lib/media";

// Addresses of product photos and brand logos (Cloudinary, resized and sent as
// WebP/AVIF; see lib/media). path → address.
export async function productImageUrls(paths: (string | null | undefined)[], width = 800) {
  const map = new Map<string, string>();
  for (const p of new Set(paths)) {
    const url = mediaUrl("product-images", p, { width });
    if (p && url) map.set(p, url);
  }
  return map;
}
