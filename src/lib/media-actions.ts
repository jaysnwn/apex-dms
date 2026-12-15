"use server";

import { requireRole } from "@/lib/auth";
import { uploadTicket, type MediaBucket, type UploadTicket } from "@/lib/media";

// The browser asks here before uploading a file to Cloudinary. The server picks
// the file name (inside the person's own business, and their own folder where
// the database checks it), with the same who-may-upload rules the Supabase
// storage policies had. The answer allows exactly one name.

export type UploadKind = "product-photo" | "brand-logo" | "company-logo" | "expense-receipt" | "delivery-proof" | "visit-photo" | "packaging-file";

// Design files are known by their name: browsers send no reliable type for them.
const DESIGN_EXTS = new Set(["ai", "eps", "psd", "cdr", "svg", "zip"]);
function designExt(name: string | undefined): string | null {
  const m = /\.([a-z0-9]{2,4})$/i.exec(name ?? "");
  const e = m?.[1].toLowerCase() ?? "";
  return DESIGN_EXTS.has(e) ? e : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// "Bill copy (1).JPG" → "Bill_copy_1_.jpg"; keeps the last 50 characters.
function cleanName(name: string | undefined, ext: string) {
  const base = (name ?? "").replace(/\.[^.]*$/, "").replace(/[^\w-]+/g, "_").slice(-50) || "file";
  return `${base}.${ext}`;
}

function extFor(type: string | undefined): string | null {
  switch (type) {
    case "image/jpeg": return "jpg";
    case "image/png": return "png";
    case "image/webp": return "webp";
    case "image/heic": return "heic";
    case "application/pdf": return "pdf";
    default: return null;
  }
}

export async function prepareUpload(input: {
  kind: UploadKind;
  type: string;          // the file's MIME type
  name?: string;         // the file's own name (receipts, proofs)
  target?: string;       // product / brand / dispatch id
  prefix?: "proof-";     // reimbursement proof among the receipts
}): Promise<{ ticket?: UploadTicket; error?: string }> {
  const ext = extFor(input.type);
  const rnd = crypto.randomUUID();
  let bucket: MediaBucket;
  let path: string;
  try {
    switch (input.kind) {
      case "product-photo": {
        const { tenant } = await requireRole("super_admin", "manager");
        if (!input.target || !UUID.test(input.target)) return { error: "Unknown product." };
        if (!ext || ext === "pdf") return { error: "Use a photo (JPG, PNG or WebP)." };
        bucket = "product-images";
        path = `${tenant.id}/${input.target}/${rnd}.${ext}`;
        break;
      }
      case "brand-logo": {
        const { tenant } = await requireRole("super_admin");
        if (!input.target || !UUID.test(input.target)) return { error: "Unknown brand." };
        if (ext !== "png" && ext !== "jpg") return { error: "Use a PNG or JPG logo." };
        bucket = "product-images";
        path = `${tenant.id}/brands/${input.target}/logo-${Date.now()}.${ext}`;
        break;
      }
      case "company-logo": {
        const { tenant } = await requireRole("super_admin");
        if (ext !== "png" && ext !== "jpg") return { error: "Use a PNG or JPG logo." };
        bucket = "branding";
        path = `${tenant.id}/logo-${Date.now()}.${ext}`;
        break;
      }
      case "expense-receipt": {
        const { tenant, user } = await requireRole();
        if (!ext) return { error: "Upload a photo or a PDF." };
        bucket = "expense-receipts";
        path = `${tenant.id}/${user.id}/${input.prefix === "proof-" ? "proof-" : ""}${rnd}-${cleanName(input.name, ext)}`;
        break;
      }
      case "delivery-proof": {
        const { tenant } = await requireRole("super_admin", "manager", "warehouse");
        if (!input.target || !UUID.test(input.target)) return { error: "Unknown dispatch." };
        if (!ext || ext === "pdf") return { error: "Use a photo." };
        bucket = "delivery-proofs";
        path = `${tenant.id}/${input.target}/${rnd}-${cleanName(input.name, ext)}`;
        break;
      }
      case "packaging-file": {
        const { tenant } = await requireRole("super_admin", "manager");
        if (!input.target || !UUID.test(input.target)) return { error: "Unknown packaging piece." };
        const e = ext ?? designExt(input.name);
        if (!e) return { error: "Use a PDF, a picture (JPG, PNG, WebP) or a design file (AI, EPS, PSD, CDR, SVG, ZIP)." };
        bucket = "packaging-files";
        path = `${tenant.id}/${input.target}/${rnd}-${cleanName(input.name, e)}`;
        break;
      }
      case "visit-photo": {
        const { tenant, user } = await requireRole();
        if (!ext || ext === "pdf") return { error: "Use a photo." };
        bucket = "visit-photos";
        path = `${tenant.id}/${user.id}/${rnd}.${ext}`;
        break;
      }
      default:
        return { error: "Unknown upload." };
    }
    return { ticket: uploadTicket(bucket, path) };
  } catch (e) {
    // requireRole redirects by throwing; let that through
    if (e && typeof e === "object" && "digest" in e) throw e;
    return { error: (e as Error).message || "Upload could not start." };
  }
}
