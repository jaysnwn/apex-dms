// Copies the files already in Supabase Storage (product photos, logos, visit
// photos, expense receipts, delivery proofs) to Cloudinary under the same
// names the app now uses (see src/lib/media.ts). Run once per database, BEFORE
// the Cloudinary code goes live there, from .github/workflows/move-media.yml.
//
// Nothing is deleted from Supabase: if the release is ever undone, the old
// code still finds every file where it was. Files already on Cloudinary are
// left as they are (overwrite=false), so running it twice is harmless.
// Invoices, payments and receipts ("documents") stay in Supabase.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CLOUDINARY_CLOUD_NAME,
//      CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET, CLOUDINARY_FOLDER,
//      DRY_RUN=1 to only list what would be copied.

import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const need = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET", "CLOUDINARY_FOLDER"];
const missing = need.filter((k) => !process.env[k]?.trim());
if (missing.length) {
  console.error(`Missing: ${missing.join(", ")}`);
  process.exit(1);
}
const cloud = process.env.CLOUDINARY_CLOUD_NAME.trim();
const apiKey = process.env.CLOUDINARY_API_KEY.trim();
const secret = process.env.CLOUDINARY_API_SECRET.trim();
const folder = process.env.CLOUDINARY_FOLDER.trim().replace(/^\/+|\/+$/g, "");
const dry = process.env.DRY_RUN === "1";

// Same rules as src/lib/media.ts
const BUCKETS = { "product-images": "upload", branding: "upload", "visit-photos": "authenticated", "expense-receipts": "authenticated", "delivery-proofs": "authenticated" };
const clean = (p) => !!p && !p.startsWith("/") && !p.includes("..") && /^[\w./-]+$/.test(p) && p.length <= 300;
const split = (p) => { const m = /^(.*)\.([a-z0-9]{2,5})$/i.exec(p); return m ? { base: m[1], ext: m[2].toLowerCase() } : { base: p, ext: null }; };
const publicId = (bucket, path) => `${folder}/${bucket}/${split(path).base}`;
const sign = (params) => createHash("sha1").update(Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&") + secret).digest("hex");
const enc = (id) => id.split("/").map(encodeURIComponent).join("/");
function deliveryUrl(bucket, path) {
  const { ext } = split(path);
  const source = `${publicId(bucket, path)}${ext ? `.${ext}` : ""}`;
  if (BUCKETS[bucket] === "upload") return `https://res.cloudinary.com/${cloud}/image/upload/v1/${enc(source)}`;
  const sig = createHash("sha1").update(source + secret).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").slice(0, 8);
  return `https://res.cloudinary.com/${cloud}/image/authenticated/s--${sig}--/v1/${enc(source)}`;
}

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

async function listAll(bucket, prefix = "") {
  const out = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: 100, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error(`${bucket}/${prefix}: ${error.message}`);
    for (const item of data ?? []) {
      const full = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) out.push(...(await listAll(bucket, full))); // a folder
      else if (item.name !== ".emptyFolderPlaceholder") out.push(full);
    }
    if (!data || data.length < 100) return out;
  }
}

let copied = 0, skipped = 0, failed = 0;
for (const [bucket, type] of Object.entries(BUCKETS)) {
  const paths = await listAll(bucket);
  console.log(`\n${bucket}: ${paths.length} file(s)`);
  for (const path of paths) {
    if (!clean(path)) { console.log(`  SKIP (name the app would not use)  ${path}`); skipped++; continue; }
    if (dry) { console.log(`  would copy  ${path}`); continue; }
    const { data: blob, error } = await supabase.storage.from(bucket).download(path);
    if (error || !blob) { console.log(`  FAIL download  ${path}: ${error?.message}`); failed++; continue; }
    const params = { overwrite: "false", public_id: publicId(bucket, path), timestamp: Math.floor(Date.now() / 1000), type };
    const form = new FormData();
    for (const [k, v] of Object.entries(params)) form.append(k, String(v));
    form.append("api_key", apiKey);
    form.append("signature", sign(params));
    form.append("file", blob, path.split("/").pop());
    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/upload`, { method: "POST", body: form });
    if (!res.ok) { console.log(`  FAIL upload  ${path}: ${res.status} ${await res.text()}`); failed++; continue; }
    const check = await fetch(deliveryUrl(bucket, path), { method: "GET" });
    if (!check.ok) { console.log(`  FAIL check  ${path}: Cloudinary answered ${check.status}`); failed++; continue; }
    console.log(`  ok  ${path}  (${blob.size} bytes)`);
    copied++;
  }
}
console.log(`\n${dry ? "Dry run. " : ""}Copied ${copied}, skipped ${skipped}, failed ${failed}.`);
process.exit(failed ? 1 : 0);
