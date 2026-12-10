"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/actions";
import { getCatalogue } from "./data";
import { brandKey } from "@/lib/brand-key";
import { flushPush, flushPushLater } from "@/lib/push";
import { KEEP_COOKIE } from "@/lib/tenant-shared";

const FIELD = ["salesman", "manager", "super_admin"] as const;

// Fresh catalogue + stock for the order screen (also cached on the phone).
export async function loadCatalogue() {
  await requireRole(...FIELD);
  const supabase = await createClient();
  return getCatalogue(supabase);
}

export type QuoteInput = {
  clientUuid: string;
  // the business the order was taken in (stamped on the phone); an order is
  // never sent into another business
  tenantId?: string;
  // who took it (stamped on the phone); never sent under another login
  userId?: string;
  retailerId: string;
  creditDays: number;
  notes: string;
  lines: { product_id: string; qty: number; discount_pct: number }[];
};

// Same retry key → same order. Each brand of a split order gets its own key, derived
// from the phone's key, so a resend never creates a second copy of any part.
export type SentQuote = { orderId: string; orderNo: string; total: number; brand: string };

// Save a quotation (never an invoice). One invoice is for one brand, so a cart
// with items of two brands becomes one quotation per brand automatically.
// Safe to resend: the same clientUuid returns the same order(s).
export async function submitQuotation(q: QuoteInput): Promise<{ ok?: boolean; orderId?: string; orderNo?: string; total?: number; orders?: SentQuote[]; error?: string }> {
  const { tenant, user } = await requireRole(...FIELD);
  if (q.tenantId && q.tenantId !== tenant.id) {
    return { error: "This order was taken for another organization. Switch to it to send the order." };
  }
  if (q.userId && q.userId !== user.id) {
    return { error: "This order was taken by another login on this phone. It is sent when that person signs in." };
  }
  if (!q.retailerId) return { error: "Choose the outlet." };
  if (!q.lines.length) return { error: "Add at least one product." };
  const supabase = await createClient();
  const { data: prods } = await supabase.from("catalog").select("id, brand_id, brand_name").in("id", q.lines.map((l) => l.product_id));
  const brandOf = new Map((prods ?? []).map((p) => [p.id as string, { id: p.brand_id as string, name: p.brand_name as string }]));
  const groups = new Map<string, { name: string; lines: QuoteInput["lines"] }>();
  for (const l of q.lines) {
    const b = brandOf.get(l.product_id);
    if (!b) return { error: "A product in the order is no longer available. Refresh the catalogue." };
    const g = groups.get(b.id) ?? { name: b.name, lines: [] };
    g.lines.push(l);
    groups.set(b.id, g);
  }
  const orders: SentQuote[] = [];
  const keys = [...groups.keys()].sort();
  for (const [i, brandId] of keys.entries()) {
    const g = groups.get(brandId)!;
    const { data: id, error } = await supabase.rpc("save_quotation", {
      p_order_id: null,
      p_retailer_id: q.retailerId,
      p_credit_days: q.creditDays,
      p_notes: q.notes || null,
      p_lines: g.lines,
      p_client_uuid: brandKey(q.clientUuid, brandId, i === 0),
    });
    if (error) return { error: orders.length ? `${orders.map((o) => o.brand).join(", ")} saved; ${g.name} failed: ${dbError(error)}` : dbError(error), orders };
    const { data: o } = await supabase.from("orders").select("order_no, grand_total").eq("id", id as string).single();
    orders.push({ orderId: id as string, orderNo: o?.order_no ?? "", total: Number(o?.grand_total ?? 0), brand: g.name });
  }
  revalidatePath("/m");
  revalidatePath("/sales");
  return { ok: true, orderId: orders[0].orderId, orderNo: orders[0].orderNo, total: orders.reduce((t, o) => t + o.total, 0), orders };
}

// ---------------------------------------------------------------------------
// New outlet from the field
// ---------------------------------------------------------------------------
const outletSchema = z.object({
  shop_name: z.string().trim().min(2, "Enter the shop name"),
  owner_name: z.string().trim().optional(),
  mobile: z.string().regex(/^[6-9][0-9]{9}$/, "Mobile must be a 10-digit number"),
  city: z.string().trim().min(2, "Enter the village / city"),
  address: z.string().trim().optional(),
  pincode: z.string().regex(/^([1-9][0-9]{5})?$/, "PIN code must be 6 digits").optional(),
  gstin: z.string().regex(/^([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])?$/, "GSTIN format is not valid").optional(),
  route_id: z.string().guid().optional().or(z.literal("")),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  force: z.boolean().optional(),
});

export async function addOutlet(input: z.input<typeof outletSchema>): Promise<{ id?: string; error?: string; similar?: { code: string; shop_name: string; city: string | null }[] }> {
  const { user, profile } = await requireRole(...FIELD);
  const parsed = outletSchema.safeParse({
    ...input,
    mobile: (input.mobile ?? "").replace(/\D/g, "").slice(-10),
    gstin: (input.gstin ?? "").toUpperCase().replace(/\s/g, "") || undefined,
    pincode: (input.pincode ?? "").trim() || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const v = parsed.data;
  const supabase = await createClient();

  const { data: dups } = await supabase.rpc("find_retailer_duplicates", {
    p_mobile: v.mobile, p_gstin: v.gstin ?? null, p_shop_name: v.shop_name, p_city: v.city, p_exclude_id: null,
  });
  const list = (dups ?? []) as { code: string; shop_name: string; city: string | null; reason: string }[];
  const hard = list.find((d) => d.reason !== "Similar shop name");
  if (hard) return { error: `${hard.reason}: ${hard.shop_name} (${hard.code}) is already registered.` };
  if (list.length && !v.force) return { similar: list.map((d) => ({ code: d.code, shop_name: d.shop_name, city: d.city })) };

  const id = crypto.randomUUID();
  const { error } = await supabase.from("retailers").insert({
    id,
    shop_name: v.shop_name,
    owner_name: v.owner_name || null,
    mobile: v.mobile,
    gstin: v.gstin || null,
    billing_city: v.city,
    billing_address: v.address || null,
    billing_pincode: v.pincode || null,
    salesman_id: profile.role === "salesman" ? user.id : null,
    route_id: v.route_id || null,
    latitude: v.latitude ?? null,
    longitude: v.longitude ?? null,
  });
  if (error) return { error: dbError(error) };
  revalidatePath("/m/outlets");
  revalidatePath("/retailers");
  return { id };
}

// ---------------------------------------------------------------------------
// Quotation: edit, then invoice it himself (0049)
// ---------------------------------------------------------------------------
export async function updateQuotation(orderId: string, q: Omit<QuoteInput, "clientUuid" | "tenantId" | "userId">): Promise<{ ok?: boolean; total?: number; error?: string }> {
  await requireRole(...FIELD);
  if (!q.lines.length) return { error: "Add at least one product." };
  const supabase = await createClient();
  // one quotation is one brand: every product must be of the quotation's brand
  const [{ data: o }, { data: prods }] = await Promise.all([
    supabase.from("orders").select("brand_id, status").eq("id", orderId).maybeSingle(),
    supabase.from("catalog").select("id, brand_id").in("id", q.lines.map((l) => l.product_id)),
  ]);
  if (!o) return { error: "Quotation not found." };
  if (o.status !== "quotation") return { error: "This order is already invoiced or cancelled, so it cannot be edited." };
  if ((prods ?? []).length !== new Set(q.lines.map((l) => l.product_id)).size) return { error: "A product in the order is no longer available. Refresh the catalogue." };
  if (o.brand_id && (prods ?? []).some((p) => p.brand_id !== o.brand_id)) return { error: "One quotation is for one brand. Take a new order for the other brand." };
  const { error } = await supabase.rpc("save_quotation", {
    p_order_id: orderId, p_retailer_id: q.retailerId, p_credit_days: q.creditDays, p_notes: q.notes || null, p_lines: q.lines, p_client_uuid: null,
  });
  if (error) return { error: dbError(error) };
  const { data: after } = await supabase.from("orders").select("grand_total").eq("id", orderId).single();
  revalidatePath("/m");
  revalidatePath(`/m/orders/${orderId}`);
  revalidatePath("/sales");
  return { ok: true, total: Number(after?.grand_total ?? 0) };
}

export type InvoiceResult = { ok?: boolean; invoiceId?: string; invoiceNo?: string; total?: number; error?: string; reason?: "stock" | "credit" | "hold" | "off" | "other" };

// The salesman's own quotation becomes an invoice: the database runs every
// check the office runs (stock, credit limit, shop on hold, GST details) and
// never lets him override one.
export async function makeInvoice(orderId: string): Promise<InvoiceResult> {
  await requireRole(...FIELD);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("confirm_order", { p_order_id: orderId });
  if (error) {
    const hint = error.hint ?? "";
    const reason: InvoiceResult["reason"] =
      hint === "STOCK_SHORT" ? "stock" : hint === "CREDIT_LIMIT" ? "credit" : hint === "SALESMAN_INVOICE_OFF" ? "off"
        : /on_hold|blocked|inactive/.test(error.message) ? "hold" : "other";
    const msg =
      reason === "stock" ? error.message.replace(/^Not enough stock: /, "Not enough stock for: ")
        : reason === "hold" ? "This shop's account is on hold or blocked, so it cannot be invoiced. The quotation stays with the office."
          : error.message;
    return { error: msg, reason };
  }
  const { data: inv } = await supabase.from("invoices").select("invoice_no, grand_total").eq("id", data as string).single();
  revalidatePath("/m");
  revalidatePath(`/m/orders/${orderId}`);
  revalidatePath("/sales");
  revalidatePath("/stock");
  await flushPushLater(); // a target may just have been hit
  return { ok: true, invoiceId: data as string, invoiceNo: inv?.invoice_no, total: Number(inv?.grand_total ?? 0) };
}

// Cancel his own quotation (before it is invoiced).
export async function cancelMyQuotation(orderId: string, reason: string): Promise<{ ok?: boolean; error?: string }> {
  await requireRole(...FIELD);
  const supabase = await createClient();
  const { data, error } = await supabase.from("orders").update({ status: "cancelled", cancel_reason: reason.trim() || "Cancelled by salesman" })
    .eq("id", orderId).eq("status", "quotation").select("id");
  if (error) return { error: dbError(error) };
  if (!data?.length) return { error: "This order cannot be cancelled any more." };
  revalidatePath("/m");
  revalidatePath(`/m/orders/${orderId}`);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export async function markNotificationsRead(ids: string[] | null): Promise<{ ok: boolean }> {
  await requireRole(...FIELD);
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_notifications_read", { p_ids: ids && ids.length ? ids : null });
  revalidatePath("/m/notifications");
  return { ok: !error };
}

export async function savePushSubscription(sub: { endpoint: string; p256dh: string; auth: string }, userAgent: string): Promise<{ ok?: boolean; error?: string }> {
  await requireRole(...FIELD);
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_push_subscription", { p_endpoint: sub.endpoint, p_p256dh: sub.p256dh, p_auth: sub.auth, p_user_agent: userAgent.slice(0, 300) });
  if (error) return { error: dbError(error) };
  return { ok: true };
}

export async function deletePushSubscription(endpoint: string): Promise<{ ok: boolean }> {
  await requireRole(...FIELD);
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_push_subscription", { p_endpoint: endpoint });
  return { ok: !error };
}

// For the "Send me a test notification" button: proves the phone receives pushes.
export async function sendTestNotification(): Promise<{ ok?: boolean; sent?: number; error?: string }> {
  await requireRole(...FIELD);
  const supabase = await createClient();
  const { error } = await supabase.rpc("notify_me_test");
  if (error) return { error: dbError(error) };
  const r = await flushPush();
  return { ok: true, sent: r.sent };
}

// ---------------------------------------------------------------------------
// One phone at a time (0049)
// ---------------------------------------------------------------------------
async function keepSignedIn(userId: string) {
  const jar = await cookies();
  if (jar.get(KEEP_COOKIE)?.value !== userId) {
    jar.set(KEEP_COOKIE, userId, { path: "/", sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 400 });
  }
}

// "Use this phone": the other phone's sign-in ends now.
export async function claimDevice(label: string): Promise<{ ok?: boolean; error?: string }> {
  const { user, profile } = await requireRole(...FIELD);
  const supabase = await createClient();
  const { error } = await supabase.rpc("device_claim", { p_label: label.slice(0, 120) });
  if (error) return { error: error.message };
  // End the other phone's sign-in at the auth server too (its refresh token stops working).
  await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
  if (profile.role === "salesman") await keepSignedIn(user.id);
  return { ok: true };
}
