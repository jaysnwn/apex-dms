import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// Photos and other files people upload (product photos, logos, visit photos,
// expense receipts, delivery proofs) live on Cloudinary. Invoices, payments and
// receipts the app makes itself stay in Supabase ("documents").
//
// The database keeps the same path as before (`<business>/<…>/<file>.<ext>`),
// so every database check on a path (is_own_upload, the logo pattern…) is
// unchanged. On Cloudinary the file sits at
// `<CLOUDINARY_FOLDER>/<bucket>/<path without extension>`; staging and
// production use different folders in the same account.
//
//   public  (product photos, brand logos, company logo): plain CDN addresses,
//           resized and served as WebP/AVIF by Cloudinary. A logo is printed on
//           every invoice and shown on the sign-in page; product photos are
//           catalogue pictures.
//   private (visit photos, expense receipts, delivery proofs, packaging design
//           files): stored as
//           "authenticated" on Cloudinary, which serves them only on a signed
//           address. The app hands out its own links (/api/media) that expire
//           after an hour, like Supabase's signed links did, and fetches the
//           file from Cloudinary behind them. A link is only made after the
//           person's own (RLS-checked) query returned the path.
//
// The Cloudinary secret never leaves the server: the browser gets a signature
// for one exact file name and uploads straight to Cloudinary.

export type MediaBucket = "product-images" | "branding" | "visit-photos" | "expense-receipts" | "delivery-proofs" | "packaging-files" | "attendance-selfies";

const PUBLIC_BUCKETS: ReadonlySet<MediaBucket> = new Set(["product-images", "branding"]);
const ALL_BUCKETS: ReadonlySet<string> = new Set(["product-images", "branding", "visit-photos", "expense-receipts", "delivery-proofs", "packaging-files", "attendance-selfies"]);

// Pictures and PDFs are Cloudinary "image" files. Design files (AI, EPS, PSD,
// CDR, SVG, ZIP) are kept as "raw" files: stored and returned exactly as
// uploaded, never converted. A raw file's Cloudinary name keeps its extension.
const IMAGE_EXTS: ReadonlySet<string> = new Set(["jpg", "jpeg", "png", "webp", "heic", "pdf"]);
type Resource = "image" | "raw";
function resourceOf(path: string): Resource {
  const { ext } = splitExt(path);
  return !ext || IMAGE_EXTS.has(ext) ? "image" : "raw";
}

export function isMediaBucket(b: string): b is MediaBucket {
  return ALL_BUCKETS.has(b);
}

function env() {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const key = process.env.CLOUDINARY_API_KEY?.trim();
  const secret = process.env.CLOUDINARY_API_SECRET?.trim();
  const folder = (process.env.CLOUDINARY_FOLDER?.trim() || "dms").replace(/^\/+|\/+$/g, "");
  return { cloud, key, secret, folder };
}

export function mediaConfigured(): boolean {
  const e = env();
  return !!(e.cloud && e.key && e.secret);
}

export const MEDIA_NOT_SET_UP = "Photo storage (Cloudinary) is not set up yet. Ask the administrator to add the Cloudinary keys.";

// A stored path is safe to turn into a Cloudinary name: no "..", no leading
// slash, only the characters the app itself writes.
export function isCleanPath(path: string | null | undefined): path is string {
  return !!path && !path.startsWith("/") && !path.includes("..") && /^[\w./-]+$/.test(path) && path.length <= 300;
}

function splitExt(path: string): { base: string; ext: string | null } {
  const m = /^(.*)\.([a-z0-9]{2,5})$/i.exec(path);
  return m ? { base: m[1], ext: m[2].toLowerCase() } : { base: path, ext: null };
}

function deliveryType(bucket: MediaBucket) {
  return PUBLIC_BUCKETS.has(bucket) ? "upload" : "authenticated";
}

export function publicId(bucket: MediaBucket, path: string): string {
  return `${env().folder}/${bucket}/${resourceOf(path) === "raw" ? path : splitExt(path).base}`;
}

// Cloudinary request signature: sorted "key=value" pairs joined with "&",
// followed by the API secret, SHA-1.
function signParams(params: Record<string, string | number>, secret: string): string {
  const s = Object.keys(params)
    .filter((k) => params[k] !== "" && params[k] !== undefined)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return createHash("sha1").update(s + secret).digest("hex");
}

function encodePath(id: string) {
  return id.split("/").map(encodeURIComponent).join("/");
}

// ---------- Uploads ----------

export type UploadTicket = { url: string; fields: Record<string, string>; path: string };

// What the browser needs to send one file straight to Cloudinary, for this
// exact path only (the signature covers the name, so it cannot be changed).
export function uploadTicket(bucket: MediaBucket, path: string): UploadTicket {
  const { cloud, key, secret } = env();
  if (!cloud || !key || !secret) throw new Error(MEDIA_NOT_SET_UP);
  if (!isCleanPath(path)) throw new Error("Bad file name.");
  const params = { public_id: publicId(bucket, path), timestamp: Math.floor(Date.now() / 1000), type: deliveryType(bucket) };
  return {
    url: `https://api.cloudinary.com/v1_1/${cloud}/${resourceOf(path)}/upload`,
    fields: { ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), api_key: key, signature: signParams(params, secret) },
    path,
  };
}

// Upload from the server (a photo sent with a server form).
export async function uploadFromServer(bucket: MediaBucket, path: string, file: Blob): Promise<{ error?: string }> {
  let ticket: UploadTicket;
  try { ticket = uploadTicket(bucket, path); } catch (e) { return { error: (e as Error).message }; }
  const form = new FormData();
  for (const [k, v] of Object.entries(ticket.fields)) form.append(k, v);
  form.append("file", file);
  try {
    const res = await fetch(ticket.url, { method: "POST", body: form });
    if (!res.ok) return { error: await uploadError(res) };
    return {};
  } catch {
    return { error: "Could not reach Cloudinary." };
  }
}

async function uploadError(res: Response) {
  try {
    const j = (await res.json()) as { error?: { message?: string } };
    return j.error?.message || `Upload failed (${res.status})`;
  } catch {
    return `Upload failed (${res.status})`;
  }
}

// Delete a file (photo removed, logo replaced). Failures are ignored: the
// record is already gone and a leftover file harms nobody.
export async function removeMedia(bucket: MediaBucket, path: string | null | undefined): Promise<void> {
  const { cloud, key, secret } = env();
  if (!cloud || !key || !secret || !isCleanPath(path)) return;
  const params = { invalidate: "true", public_id: publicId(bucket, path), timestamp: Math.floor(Date.now() / 1000), type: deliveryType(bucket) };
  const form = new FormData();
  for (const [k, v] of Object.entries(params)) form.append(k, String(v));
  form.append("api_key", key);
  form.append("signature", signParams(params, secret));
  try {
    await fetch(`https://api.cloudinary.com/v1_1/${cloud}/${resourceOf(path)}/destroy`, { method: "POST", body: form });
  } catch {
    /* ignored */
  }
}

// ---------- Showing files ----------

// Address of a public file. `transform` is a Cloudinary transformation, e.g.
// "c_limit,w_400"; by default the picture is sent in the best format and
// quality the browser takes. original=true gives the file exactly as stored
// (PDFs need PNG/JPG bytes).
export function mediaUrl(bucket: MediaBucket, path: string | null | undefined, opts: { width?: number; original?: boolean } = {}): string | null {
  const { cloud } = env();
  if (!cloud || !isCleanPath(path) || !PUBLIC_BUCKETS.has(bucket)) return null;
  const id = encodePath(publicId(bucket, path));
  if (opts.original) {
    const { ext } = splitExt(path);
    return `https://res.cloudinary.com/${cloud}/image/upload/v1/${id}${ext ? `.${ext}` : ""}`;
  }
  const t = ["f_auto", "q_auto", ...(opts.width ? ["c_limit", `w_${opts.width}`] : [])].join(",");
  return `https://res.cloudinary.com/${cloud}/image/upload/${t}/v1/${id}`;
}

// Signed Cloudinary address of a private file, as stored (server use only).
function signedPrivateUrl(bucket: MediaBucket, path: string): string | null {
  const { cloud, secret } = env();
  if (!cloud || !secret) return null;
  const { ext } = splitExt(path);
  const kind = resourceOf(path);
  const source = kind === "raw" ? publicId(bucket, path) : `${publicId(bucket, path)}${ext ? `.${ext}` : ""}`;
  const sig = createHash("sha1").update(source + secret).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").slice(0, 8);
  return `https://res.cloudinary.com/${cloud}/${kind}/authenticated/s--${sig}--/v1/${encodePath(source)}`;
}

function linkKey() {
  const { secret } = env();
  return secret ? `media-link:${secret}` : null;
}

function linkSig(bucket: string, path: string, exp: number, key: string) {
  return createHmac("sha256", key).update(`${bucket}\n${path}\n${exp}`).digest("base64url");
}

// The app's own link to a private file, valid for `seconds` (default 1 hour).
export function privateMediaLink(bucket: MediaBucket, path: string | null | undefined, seconds = 3600): string | null {
  const key = linkKey();
  if (!key || !isCleanPath(path) || PUBLIC_BUCKETS.has(bucket)) return null;
  const exp = Math.floor(Date.now() / 1000) + seconds;
  const q = new URLSearchParams({ b: bucket, p: path, e: String(exp), s: linkSig(bucket, path, exp, key) });
  return `/api/media?${q.toString()}`;
}

// Links for many paths at once (path → link).
export function privateMediaLinks(bucket: MediaBucket, paths: (string | null | undefined)[], seconds = 3600): Map<string, string> {
  const map = new Map<string, string>();
  for (const p of new Set(paths)) {
    const link = privateMediaLink(bucket, p, seconds);
    if (p && link) map.set(p, link);
  }
  return map;
}

// Checks one of the app's links; returns the Cloudinary address to fetch.
export function resolvePrivateLink(q: URLSearchParams): { url: string; path: string; expires: number } | null {
  const key = linkKey();
  const bucket = q.get("b") ?? "";
  const path = q.get("p") ?? "";
  const exp = Number(q.get("e"));
  const sig = q.get("s") ?? "";
  if (!key || !isMediaBucket(bucket) || PUBLIC_BUCKETS.has(bucket) || !isCleanPath(path)) return null;
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) return null;
  const want = Buffer.from(linkSig(bucket, path, exp, key));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const url = signedPrivateUrl(bucket, path);
  return url ? { url, path, expires: exp } : null;
}

// The bytes of a public file (logos printed on PDFs).
export async function fetchMedia(bucket: MediaBucket, path: string): Promise<Buffer | null> {
  const url = mediaUrl(bucket, path, { original: true });
  if (!url) return null;
  try {
    const res = await fetch(url, { cache: "no-store" });
    return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
  } catch {
    return null;
  }
}
