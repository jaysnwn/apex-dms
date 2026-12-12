"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { LOGO_BUCKET, LOGO_PATH_RE } from "@/lib/branding";
import { removeMedia } from "@/lib/media";
import { ALL_PAYMENT_METHODS, DEFAULT_PAYMENT_METHODS } from "@/lib/business-shared";

export type SettingsState = { ok?: string; error?: string };

const optional = z.string().trim().transform((v) => v || null);

const schema = z.object({
  legal_name: z.string().trim().min(2, "Enter the company name"),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])?$/, "GSTIN format is not valid")
    .transform((v) => v || null),
  state_code: z.string().trim().regex(/^[0-9]{2}$/, "State code is 2 digits, e.g. 27 for Maharashtra"),
  address: optional,
  phone: optional,
  email: optional,
  bank_details: optional,
  invoice_terms: optional,
  doc_prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,6}$/, "Prefix: 2–6 letters or digits"),
  billing_max_discount: z.coerce.number().min(0).max(100, "Discount limit is 0–100%"),
  salesman_max_discount: z.coerce.number().min(0).max(100, "Discount limit is 0–100%"),
  // the checkbox posts "off" (hidden field) and, when ticked, also "on": the last one wins
  salesman_can_invoice: z.string().transform((v) => v === "on"),
  reorder_lead_days: z.coerce.number().int().min(0).max(180),
  reorder_cover_days: z.coerce.number().int().min(1).max(365),
  expense_claim_days: z.coerce.number().int().min(1, "Claim window is 1–365 days").max(365, "Claim window is 1–365 days"),
  geofence_radius_m: z.coerce.number().int().min(20, "Shop radius is 20–5000 m").max(5000, "Shop radius is 20–5000 m"),
  gps_min_accuracy_m: z.coerce.number().int().min(5, "GPS accuracy is 5–2000 m").max(2000, "GPS accuracy is 5–2000 m"),
  live_location_minutes: z.coerce.number().int().min(2).max(120),
  customer_term: z.enum(["retailer", "distributor"]),
});

export async function saveSettings(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const { tenant } = await requireRole("super_admin");
  const parsed = schema.safeParse({ ...Object.fromEntries(formData), salesman_can_invoice: formData.getAll("salesman_can_invoice").includes("on") ? "on" : "off" });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const picked = formData.getAll("payment_methods").map(String);
  const methods = ALL_PAYMENT_METHODS.filter((m) => picked.includes(m));
  if (!methods.length) return { error: "Choose at least one way customers pay." };
  // The standard choices (cash + UPI, retailers) are saved as "not set", exactly as a business that never chose.
  const isDefault = methods.length === DEFAULT_PAYMENT_METHODS.length && DEFAULT_PAYMENT_METHODS.every((m) => methods.includes(m));
  const data = {
    ...parsed.data,
    customer_term: parsed.data.customer_term === "retailer" ? null : parsed.data.customer_term,
    payment_methods: isDefault ? null : methods,
  };
  if (data.gstin && data.gstin.slice(0, 2) !== data.state_code) {
    return { error: "The first two digits of the GSTIN must match the state code." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("company_settings").update(data).eq("tenant_id", tenant.id);
  if (error) return { error: error.message };

  revalidatePath("/", "layout");
  return { ok: "Company details saved." };
}

// The business's logo (uploaded from the browser to Cloudinary, branding/<business>/logo-….png).
// Shown in the app, on the business's sign-in page and on every document.
export async function setCompanyLogo(path: string | null): Promise<SettingsState> {
  const { tenant } = await requireRole("super_admin");
  if (path && !(path.startsWith(`${tenant.id}/`) && LOGO_PATH_RE.test(path))) return { error: "Wrong file location." };
  const supabase = await createClient();
  const { data: old } = await supabase.from("company_settings").select("logo_path").eq("tenant_id", tenant.id).single();
  const { error } = await supabase.from("company_settings").update({ logo_path: path }).eq("tenant_id", tenant.id);
  if (error) return { error: error.message };
  if (old?.logo_path && old.logo_path !== path) await removeMedia(LOGO_BUCKET, old.logo_path as string);
  revalidatePath("/", "layout");
  return { ok: path ? "Logo saved." : "Logo removed." };
}
