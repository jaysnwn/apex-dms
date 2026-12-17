"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/actions";
import { normaliseMobile } from "@/lib/format";
import { productImageUrls } from "@/lib/images";
import { searchSource, searchWords } from "@/lib/search-words";
import { brandKey } from "@/lib/brand-key";
import type { WriteOffReason } from "@/lib/write-off";
import { flushPushLater } from "@/lib/push";
import type { ReturnCondition } from "@/lib/returns";

export type SavedDoc = { orderId: string; orderNo?: string; invoiceId?: string; invoiceNo?: string; brandId: string; brandName: string; total: number };
export type SaveResult = { ok?: boolean; error?: string; hint?: string; orderId?: string; invoiceId?: string; invoiceNo?: string; paid?: number; docs?: SavedDoc[] };

export type OrderLineInput = { product_id: string; qty: number; discount_pct?: number; unit_price?: number | null };

// Save (create or edit) a quotation; optionally confirm it straight into an invoice.
//
// One cart may hold products of several brands. An order / invoice is always for
// ONE brand (its own number series, its own GST treatment), so the cart is split:
// one quotation — and, when confirmed, one invoice — per brand. Money paid at the
// counter is applied to those invoices in turn.
export async function saveOrder(input: {
  orderId?: string | null;
  // Auto-save: the quotation already saved for each brand in this cart. When given,
  // each brand's quotation is updated in place and orderId is not used.
  orderIds?: Record<string, string>;
  retailerId: string;
  creditDays: number;
  notes: string;
  lines: OrderLineInput[];
  clientUuid?: string;
  confirm?: boolean;
  overrideCredit?: boolean;
  overrideStock?: boolean;
  payment?: { amount: number; method: "cash" | "upi"; reference?: string } | null;
  // Manager / Super Admin only: whose target it counts in ("office" = nobody).
  // Left out, an office quotation takes the shop's salesman.
  salesman?: string;
  // Super Admin, Manager, Billing: the quotation's date (left out: today). When the
  // sale is invoiced straight away, the invoice and any money taken get it too.
  orderDate?: string | null;
}): Promise<SaveResult> {
  const { profile } = await requireRole("super_admin", "manager", "billing", "salesman");
  if (!input.retailerId) return { error: "Choose a retailer." };
  if (input.lines.length === 0) return { error: "Add at least one product." };

  const supabase = await createClient();
  const { data: prods } = await supabase.from("catalog").select("id, brand_id, brand_name").in("id", input.lines.map((l) => l.product_id));
  const brandOf = new Map((prods ?? []).map((p) => [p.id as string, { id: p.brand_id as string, name: p.brand_name as string }]));
  const groups = new Map<string, { name: string; lines: OrderLineInput[] }>();
  for (const l of input.lines) {
    const b = brandOf.get(l.product_id);
    if (!b) return { error: "A product in the cart is no longer available. Refresh and try again." };
    const g = groups.get(b.id) ?? { name: b.name, lines: [] };
    g.lines.push(l);
    groups.set(b.id, g);
  }

  // Editing a draft: it keeps its brand; any other brand in the cart becomes a new quotation.
  let editBrand: string | null = null;
  const byBrand = input.orderIds;
  if (!byBrand && input.orderId) {
    const { data: o } = await supabase.from("orders").select("brand_id").eq("id", input.orderId).maybeSingle();
    editBrand = (o?.brand_id as string | null) ?? null;
    if (editBrand && !groups.has(editBrand)) {
      return { error: "This draft's products were all removed. Cancel the draft instead, or add one of its brand's products back." };
    }
  }

  const keys = [...groups.keys()].sort((a, b) => (a === editBrand ? -1 : b === editBrand ? 1 : a.localeCompare(b)));
  const docs: SavedDoc[] = [];
  for (const [i, brandId] of keys.entries()) {
    const g = groups.get(brandId)!;
    const existing = byBrand
      ? byBrand[brandId] ?? null
      : input.orderId && (brandId === editBrand || (!editBrand && i === 0)) ? input.orderId : null;
    const { data: orderId, error } = await supabase.rpc("save_quotation", {
      p_order_id: existing,
      p_retailer_id: input.retailerId,
      p_credit_days: input.creditDays,
      p_notes: input.notes,
      p_lines: g.lines,
      // With auto-save every brand gets its own derived key, so a brand added later never
      // reuses the key of a brand that was saved (and perhaps cancelled) before it.
      p_client_uuid: existing ? null : input.clientUuid ? brandKey(input.clientUuid, brandId, byBrand ? false : i === 0) : null,
      ...salesmanArgs(input.salesman),
      ...(input.orderDate ? { p_order_date: input.orderDate } : {}),
    });
    if (error) {
      const done = docs.map((d) => d.brandName).join(", ");
      return { error: done ? `${done} saved; ${g.name} failed: ${dbError(error)}` : dbError(error), orderId: docs[0]?.orderId, docs };
    }
    const { data: o } = await supabase.from("orders").select("order_no, grand_total").eq("id", orderId as string).single();
    docs.push({ orderId: orderId as string, orderNo: o?.order_no ?? undefined, brandId, brandName: g.name, total: Number(o?.grand_total ?? 0) });
  }

  revalidatePath("/sales/quotations");
  const first = docs[0];
  if (!input.confirm || profile.role === "salesman") return { ok: true, orderId: first.orderId, docs };

  for (const d of docs) {
    const res = await confirmOrder(d.orderId, input.overrideCredit ?? false, input.overrideStock ?? false, input.orderDate);
    if (!res.invoiceId) {
      const made = docs.filter((x) => x.invoiceId);
      return {
        error: made.length ? `${made.map((x) => `${x.brandName} invoice ${x.invoiceNo}`).join(", ")} created; ${d.brandName} not invoiced: ${res.error}` : res.error,
        hint: res.hint, orderId: first.orderId, invoiceId: made[0]?.invoiceId, invoiceNo: made.map((x) => x.invoiceNo).join(" + ") || undefined, docs,
      };
    }
    d.invoiceId = res.invoiceId;
    d.invoiceNo = res.invoiceNo;
  }
  const invoiced = { ok: true, orderId: first.orderId, invoiceId: first.invoiceId, invoiceNo: docs.map((d) => d.invoiceNo).join(" + "), docs };
  if (!input.payment || !(input.payment.amount > 0)) return invoiced;

  const pay = await payAtCounter(input.retailerId, docs.map((d) => d.invoiceId!), input.payment, input.clientUuid, input.orderDate);
  if (pay.error) return { ...invoiced, error: pay.error };
  return pay.paid ? { ...invoiced, paid: pay.paid } : invoiced;
}

// The database arguments for a chosen salesman: a person, or "office" for nobody.
function salesmanArgs(choice?: string): { p_salesman?: string; p_no_salesman?: boolean } {
  if (!choice) return {};
  return choice === "office" ? { p_no_salesman: true } : { p_salesman: choice };
}

// The shop's own salesman, else its route's (null for none, or a personal customer).
export async function shopSalesman(retailerId: string): Promise<string | null> {
  await requireRole("super_admin", "manager", "billing");
  const supabase = await createClient();
  const { data } = await supabase.rpc("shop_salesman", { p_retailer_id: retailerId });
  return (data as string | null) ?? null;
}

// Money received at the counter goes against these invoices (not the oldest bill).
async function payAtCounter(
  retailerId: string,
  invoiceIds: string[],
  payment: { amount: number; method: "cash" | "upi"; reference?: string },
  clientUuid?: string,
  paymentDate?: string | null,
): Promise<{ paid?: number; error?: string }> {
  if (payment.method !== "cash" && payment.method !== "upi") return { error: "Invoice created, but the payment was not saved: shops pay by cash or UPI only." };
  const supabase = await createClient();
  const { data: invs } = await supabase.from("invoices").select("id, grand_total, order_id").in("id", invoiceIds);
  // Paid with the bill: it counts for the same salesman as the order. Only a Manager
  // or Super Admin can name him; for billing staff the shop's salesman is used, as for the order.
  const { profile } = await requireRole("super_admin", "manager", "billing", "salesman");
  let choice: string | undefined;
  if (profile.role === "super_admin" || profile.role === "manager") {
    const { data: o } = await supabase.from("orders").select("salesman_id").eq("id", (invs ?? [])[0]?.order_id ?? "").maybeSingle();
    if (o) choice = (o.salesman_id as string | null) ?? "office";
  }
  const totalOf = new Map((invs ?? []).map((v) => [v.id as string, Number(v.grand_total)]));
  let left = Math.round(payment.amount * 100) / 100;
  const allocations: { invoice_id: string; amount: number }[] = [];
  for (const id of invoiceIds) {
    if (left <= 0) break;
    const take = Math.min(left, totalOf.get(id) ?? 0);
    if (take > 0) { allocations.push({ invoice_id: id, amount: take }); left = Math.round((left - take) * 100) / 100; }
  }
  const amount = allocations.reduce((t, a) => t + a.amount, 0);
  if (!(amount > 0)) return {};
  const { error: payErr } = await supabase.rpc("record_payment", {
    p_retailer_id: retailerId, p_amount: Math.round(amount * 100) / 100, p_method: payment.method, p_payment_date: paymentDate || null,
    p_reference: payment.reference || null, p_cheque_date: null, p_bank: null, p_notes: "Paid at billing",
    p_allocations: allocations, p_visit_id: null, p_client_uuid: clientUuid ?? null,
    ...salesmanArgs(choice),
  });
  revalidatePath("/payments");
  if (payErr) return { error: `Invoice created, but the payment was not saved: ${dbError(payErr)}` };
  await flushPushLater();
  return { paid: Math.round(amount * 100) / 100 };
}

// Step 3 of billing: the invoice draft is confirmed. The quotation becomes an
// invoice (confirm_order runs the stock, credit and GST-details checks), then any
// money taken at the counter is recorded against it. The office may date the
// invoice (any day up to today); money taken with it gets the same date.
export async function confirmInvoiceDraft(input: {
  orderId: string;
  overrideCredit?: boolean;
  overrideStock?: boolean;
  payment?: { amount: number; method: "cash" | "upi"; reference?: string } | null;
  clientUuid?: string;
  invoiceDate?: string | null;
}): Promise<SaveResult> {
  const res = await confirmOrder(input.orderId, input.overrideCredit ?? false, input.overrideStock ?? false, input.invoiceDate);
  if (!res.invoiceId || !input.payment || !(input.payment.amount > 0)) return res;
  const supabase = await createClient();
  const { data: o } = await supabase.from("orders").select("retailer_id").eq("id", input.orderId).single();
  const pay = await payAtCounter(o!.retailer_id as string, [res.invoiceId], input.payment, input.clientUuid, input.invoiceDate);
  return pay.error ? { ...res, error: pay.error } : { ...res, paid: pay.paid };
}

export async function confirmOrder(orderId: string, overrideCredit = false, overrideStock = false, invoiceDate?: string | null): Promise<SaveResult> {
  await requireRole("super_admin", "manager", "billing");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("confirm_order", {
    p_order_id: orderId, p_override_credit: overrideCredit, p_override_stock: overrideStock,
    ...(invoiceDate ? { p_invoice_date: invoiceDate } : {}),
  });
  if (error) return { error: error.message, hint: error.hint ?? undefined, orderId };
  await flushPushLater();
  const { data: inv } = await supabase.from("invoices").select("invoice_no").eq("id", data as string).single();
  revalidatePath("/sales");
  revalidatePath("/stock");
  return { ok: true, invoiceId: data as string, invoiceNo: inv?.invoice_no, orderId };
}

export async function cancelQuotation(orderId: string, reason: string): Promise<SaveResult> {
  await requireRole("super_admin", "manager", "billing", "salesman");
  const supabase = await createClient();
  const { error } = await supabase
    .from("orders")
    .update({ status: "cancelled", cancel_reason: reason || "Cancelled" })
    .eq("id", orderId)
    .eq("status", "quotation");
  if (error) return { error: dbError(error) };
  revalidatePath("/sales/quotations");
  return { ok: true };
}

export async function cancelInvoice(invoiceId: string, reason: string): Promise<SaveResult> {
  await requireRole("super_admin", "manager", "billing");
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_invoice", { p_invoice_id: invoiceId, p_reason: reason });
  if (error) return { error: error.message };
  revalidatePath("/sales");
  revalidatePath(`/sales/invoices/${invoiceId}`);
  return { ok: true };
}

export async function createCreditNote(
  invoiceId: string,
  note: string,
  lines: { invoice_line_id: string; qty: number; condition: ReturnCondition; problem: string }[],
  returnId: string // the same id again = the same return, not a second one
): Promise<SaveResult & { creditNoteId?: string; returned?: ReturnSummary }> {
  await requireRole("super_admin", "manager", "billing");
  const supabase = await createClient();
  const { data: disp } = await supabase.from("dispatches").select("status").eq("invoice_id", invoiceId).maybeSingle();
  if (disp?.status !== "dispatched" && disp?.status !== "delivered")
    return { error: "These goods have not been dispatched yet. Cancel the invoice and make a new one, or dispatch it first and then record the return." };
  const { data: inv } = await supabase.from("invoices").select("retailer_id").eq("id", invoiceId).maybeSingle();
  if (!inv) return { error: "Invoice not found." };
  const [before, invBefore] = await Promise.all([
    supabase.from("retailer_balances").select("outstanding, unallocated").eq("retailer_id", inv.retailer_id).maybeSingle(),
    supabase.from("invoice_balances").select("balance").eq("invoice_id", invoiceId).maybeSingle(),
  ]);
  const picked = lines.filter((l) => l.qty > 0);
  const { data: ids, error } = await supabase.rpc("record_shop_return", { p_retailer_id: inv.retailer_id, p_lines: picked, p_note: note.trim() || null, p_return_id: returnId });
  if (error) return { error: error.message };
  const noteId = ids?.[0];
  if (!noteId) return { error: "Could not save the return. Try again." };
  const [{ data: cn }, after] = await Promise.all([
    supabase.from("credit_notes").select("credit_note_no, grand_total").eq("id", noteId).maybeSingle(),
    supabase.from("retailer_balances").select("outstanding, unallocated").eq("retailer_id", inv.retailer_id).maybeSingle(),
  ]);
  revalidatePath(`/sales/invoices/${invoiceId}`);
  for (const p of [`/retailers/${inv.retailer_id}`, "/payments/outstanding", "/sales/returns/past", "/stock", "/stock/damaged"]) revalidatePath(p);
  const units = (good: boolean) => picked.filter((l) => (l.condition === "good") === good).reduce((t, l) => t + l.qty, 0);
  const credit = Number(after.data?.unallocated ?? 0);
  return {
    ok: true,
    creditNoteId: noteId,
    returned: {
      number: cn?.credit_note_no ?? "",
      amount: Number(cn?.grand_total ?? 0),
      restocked: units(true),
      damaged: units(false),
      outstanding: Number(after.data?.outstanding ?? 0),
      outstandingBefore: Number(before.data?.outstanding ?? 0),
      credit,
      creditBefore: Number(before.data?.unallocated ?? 0),
      invoiceUnpaidBefore: Math.max(0, Number(invBefore.data?.balance ?? 0)),
    },
  };
}

export type ReturnSummary = {
  number: string;
  amount: number;
  restocked: number; // units back in stock
  damaged: number; // units on the damaged products list
  outstanding: number;
  outstandingBefore: number;
  credit: number;
  creditBefore: number;
  invoiceUnpaidBefore: number;
};

// ---------- Lookups for the order builder ----------

export type PickerProduct = {
  id: string;
  name: string;
  sku: string;
  brand_id: string;
  brand_name: string;
  unit_code: string;
  retailer_price: number;
  retailer_price_mode: "inclusive" | "exclusive";
  mrp: number;
  gst_rate: number;
  available: number;
  image_url?: string;
  category_id?: string | null;
  category_name?: string | null;
  barcode?: string | null;
  description?: string | null;
};

const PRODUCT_COLS = "id, name, sku, barcode, description, brand_id, brand_name, category_id, category_name, unit_code, retailer_price, retailer_price_mode, mrp, gst_rate, image_path";

async function toPicker(supabase: Awaited<ReturnType<typeof createClient>>, rows: Record<string, unknown>[], withImages: boolean): Promise<PickerProduct[]> {
  const ids = rows.map((r) => r.id as string);
  const stock: { product_id: string; available: number }[] = [];
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await supabase.from("product_stock").select("product_id, available").in("product_id", ids.slice(i, i + 300));
    stock.push(...((data ?? []) as { product_id: string; available: number }[]));
  }
  const sMap = new Map(stock.map((s) => [s.product_id, Number(s.available)]));
  const urls = withImages ? await productImageUrls(rows.map((r) => r.image_path as string | null), 400) : new Map<string, string>();
  return rows.map((r) => ({
    id: r.id as string, name: r.name as string, sku: r.sku as string, brand_id: r.brand_id as string, brand_name: r.brand_name as string,
    unit_code: r.unit_code as string, retailer_price: Number(r.retailer_price), retailer_price_mode: r.retailer_price_mode as "inclusive" | "exclusive",
    mrp: Number(r.mrp), gst_rate: Number(r.gst_rate), available: sMap.get(r.id as string) ?? 0,
    image_url: r.image_path ? urls.get(r.image_path as string) : undefined,
    category_id: (r.category_id as string) ?? null, category_name: (r.category_name as string) ?? null,
    barcode: (r.barcode as string) ?? null, description: (r.description as string) ?? null,
  }));
}

// Every word must match somewhere (name, SKU, barcode, category or description):
// "65W" finds all 65W products, "type c" finds "Type-C Cable 1m".
export async function searchProducts(q: string, brandId?: string, withImages = false): Promise<PickerProduct[]> {
  await requireRole();
  const supabase = await createClient();
  const words = searchWords(q);
  const limit = withImages ? 120 : 15;
  // With words: the database finds the matches through its search index first
  // (search_catalog), then sorts and cuts. Without: the first products by name.
  let query = words.length
    ? supabase.rpc("search_catalog", { p_words: words, p_limit: limit, p_active: true, p_brand: brandId ?? null }).select(PRODUCT_COLS)
    : supabase.from("catalog").select(PRODUCT_COLS).eq("is_active", true).order("name").limit(limit);
  if (brandId && !words.length) query = query.eq("brand_id", brandId);
  const { data } = await query;
  return toPicker(supabase, (data ?? []) as Record<string, unknown>[], withImages);
}

// The whole active catalogue of one brand (with photos and stock) for the billing screen:
// searching and category tabs then work instantly in the browser.
export async function loadBillingCatalogue(brandId?: string | null): Promise<{ products: PickerProduct[]; categories: { id: string; name: string }[] }> {
  await requireRole("super_admin", "manager", "billing", "salesman");
  const supabase = await createClient();
  const [{ data: rows }, { data: cats }] = await Promise.all([
    brandId
      ? supabase.from("catalog").select(PRODUCT_COLS).eq("is_active", true).eq("brand_id", brandId).order("name").limit(2000)
      : supabase.from("catalog").select(PRODUCT_COLS).eq("is_active", true).order("name").limit(3000),
    brandId
      ? supabase.from("categories").select("id, name").eq("brand_id", brandId).eq("is_active", true).order("sort_order").order("name")
      : supabase.from("categories").select("id, name, brands(name)").eq("is_active", true).order("sort_order").order("name"),
  ]);
  // All brands at once: say which brand a category belongs to.
  const categories = (cats ?? []).map((c) => {
    const b = (c as { brands?: { name: string } | null }).brands?.name;
    return { id: c.id as string, name: brandId || !b ? (c.name as string) : `${c.name} · ${b}` };
  });
  return { products: await toPicker(supabase, (rows ?? []) as Record<string, unknown>[], true), categories };
}

// What this shop usually buys from the brand, and its last invoice (to repeat it).
export async function retailerUsuals(retailerId: string, brandId?: string | null): Promise<{ usual: { product_id: string; qty: number; times: number }[]; last: { invoice_no: string; invoice_date: string; lines: { product_id: string; qty: number }[] } | null }> {
  await requireRole("super_admin", "manager", "billing", "salesman");
  const supabase = await createClient();
  const since = new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10);
  let query = supabase.from("sales_register").select("invoice_id, invoice_no, invoice_date, product_id, qty")
    .eq("retailer_id", retailerId).gte("invoice_date", since).order("invoice_date", { ascending: false }).limit(500);
  if (brandId) query = query.eq("brand_id", brandId);
  const { data } = await query;
  const rows = data ?? [];
  const agg = new Map<string, { qty: number; invoices: Set<string> }>();
  for (const r of rows) {
    const a = agg.get(r.product_id) ?? { qty: 0, invoices: new Set<string>() };
    a.qty += Number(r.qty); a.invoices.add(r.invoice_id);
    agg.set(r.product_id, a);
  }
  const usual = [...agg.entries()].map(([product_id, a]) => ({ product_id, times: a.invoices.size, qty: Math.max(1, Math.round(a.qty / a.invoices.size)) }))
    .sort((x, y) => y.times - x.times || y.qty - x.qty).slice(0, 8);
  const lastId = rows[0]?.invoice_id;
  const last = lastId ? {
    invoice_no: rows[0].invoice_no, invoice_date: rows[0].invoice_date,
    lines: rows.filter((r) => r.invoice_id === lastId).map((r) => ({ product_id: r.product_id, qty: Number(r.qty) })),
  } : null;
  return { usual, last };
}

export type PickerRetailer = {
  id: string;
  code: string;
  shop_name: string;
  owner_name: string | null;
  mobile: string;
  billing_city: string | null;
  billing_state_code: string;
  credit_days: number;
  credit_limit: number;
  status: string;
  outstanding: number;
  overdue: number;
  credit?: number; // shop credit, spent on the next invoice

  gstin?: string | null;
  billing_address?: string | null;
  billing_pincode?: string | null;
};

const RETAILER_COLS = "id, code, shop_name, owner_name, mobile, gstin, billing_address, billing_city, billing_pincode, billing_state_code, credit_days, credit_limit, status";

export async function searchRetailers(q: string): Promise<PickerRetailer[]> {
  await requireRole();
  const supabase = await createClient();
  const words = searchWords(q);
  const { data } = await searchSource(supabase, "retailer_directory", "search_retailer_directory", words)
    .select(RETAILER_COLS)
    .neq("status", "inactive")
    .order("shop_name")
    .limit(15);
  const rows = data ?? [];
  const ids = rows.map((r) => r.id);
  const { data: bal } = ids.length
    ? await supabase.from("retailer_balances").select("retailer_id, outstanding, overdue, unallocated").in("retailer_id", ids)
    : { data: [] };
  const bMap = new Map((bal ?? []).map((b) => [b.retailer_id as string, b]));
  return rows.map((r) => ({
    ...r,
    credit_days: Number(r.credit_days),
    credit_limit: Number(r.credit_limit),
    outstanding: Number(bMap.get(r.id)?.outstanding ?? 0),
    credit: Number(bMap.get(r.id)?.unallocated ?? 0),
    overdue: Number(bMap.get(r.id)?.overdue ?? 0),
  })) as PickerRetailer[];
}

// Create a retailer from inside New Order (minimal fields, duplicate check).
const quickSchema = z.object({
  shop_name: z.string().trim().min(2, "Enter the shop name"),
  owner_name: z.string().trim().optional(),
  mobile: z.string().regex(/^[6-9][0-9]{9}$/, "Mobile must be a 10-digit number"),
  billing_city: z.string().trim().optional(),
  gstin: z
    .string()
    .regex(/^([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])?$/, "GSTIN format is not valid")
    .optional(),
  billing_address: z.string().trim().optional(),
  billing_pincode: z.string().regex(/^([1-9][0-9]{5})?$/, "PIN code must be 6 digits").optional(),
  billing_state_code: z.string().regex(/^[0-9]{2}$/).optional(),
  force: z.boolean().optional(),
});

export async function quickCreateRetailer(
  input: z.input<typeof quickSchema>
): Promise<{ retailer?: PickerRetailer; error?: string; similar?: { code: string; shop_name: string; city: string | null }[] }> {
  const { user, profile } = await requireRole("super_admin", "manager", "billing", "salesman");
  const parsed = quickSchema.safeParse({
    ...input,
    mobile: normaliseMobile(input.mobile ?? ""),
    gstin: (input.gstin ?? "").toUpperCase().replace(/\s/g, "") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const v = parsed.data;
  const supabase = await createClient();

  const { data: dups } = await supabase.rpc("find_retailer_duplicates", {
    p_mobile: v.mobile,
    p_gstin: v.gstin ?? null,
    p_shop_name: v.shop_name,
    p_city: v.billing_city ?? null,
    p_exclude_id: null,
  });
  const list = (dups ?? []) as { code: string; shop_name: string; city: string | null; reason: string }[];
  const hard = list.find((d) => d.reason !== "Similar shop name");
  if (hard) return { error: `${hard.reason}: ${hard.shop_name} (${hard.code}) already exists. Search for it instead.` };
  if (list.length && !v.force) return { similar: list.map((d) => ({ code: d.code, shop_name: d.shop_name, city: d.city })) };

  const { data: route } =
    profile.role === "salesman"
      ? await supabase.from("routes").select("id").eq("default_salesman_id", user.id).eq("is_active", true).limit(1).maybeSingle()
      : { data: null };

  const { data, error } = await supabase
    .from("retailers")
    .insert({
      shop_name: v.shop_name,
      owner_name: v.owner_name || null,
      mobile: v.mobile,
      gstin: v.gstin || null,
      billing_city: v.billing_city || null,
      billing_address: v.billing_address || null,
      billing_pincode: v.billing_pincode || null,
      ...(v.billing_state_code && !v.gstin ? { billing_state_code: v.billing_state_code } : {}),
      salesman_id: profile.role === "salesman" ? user.id : null,
      route_id: route?.id ?? null,
    })
    .select(RETAILER_COLS)
    .single();
  if (error) return { error: dbError(error) };
  revalidatePath("/retailers");
  return { retailer: { ...data, credit_days: Number(data.credit_days), credit_limit: Number(data.credit_limit), outstanding: 0, overdue: 0 } as PickerRetailer };
}

// Complete a shop's billing details from the billing screen (office roles).
const billingSchema = z.object({
  gstin: z.string().regex(/^([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])?$/, "GSTIN format is not valid").optional(),
  billing_address: z.string().trim().min(3, "Enter the billing address"),
  billing_city: z.string().trim().optional(),
  billing_pincode: z.string().regex(/^[1-9][0-9]{5}$/, "PIN code must be 6 digits"),
  billing_state_code: z.string().regex(/^[0-9]{2}$/, "Choose the state"),
  owner_name: z.string().trim().optional(),
});
export async function updateRetailerBilling(id: string, input: z.input<typeof billingSchema>): Promise<{ retailer?: PickerRetailer; error?: string }> {
  await requireRole("super_admin", "manager", "billing");
  const parsed = billingSchema.safeParse({ ...input, gstin: (input.gstin ?? "").toUpperCase().replace(/\s/g, "") || undefined });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const v = parsed.data;
  if (v.gstin && v.gstin.slice(0, 2) !== v.billing_state_code) return { error: "The state does not match the GSTIN (first two digits)." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("retailers").update({
    gstin: v.gstin ?? null, billing_address: v.billing_address, billing_city: v.billing_city || null,
    billing_pincode: v.billing_pincode, billing_state_code: v.billing_state_code, ...(v.owner_name ? { owner_name: v.owner_name } : {}),
  }).eq("id", id).select(RETAILER_COLS).single();
  if (error) return { error: dbError(error) };
  const { data: b } = await supabase.from("retailer_balances").select("outstanding, overdue, unallocated").eq("retailer_id", id).maybeSingle();
  revalidatePath("/retailers");
  return { retailer: { ...data, credit_days: Number(data.credit_days), credit_limit: Number(data.credit_limit), outstanding: Number(b?.outstanding ?? 0), overdue: Number(b?.overdue ?? 0), credit: Number(b?.unallocated ?? 0) } as PickerRetailer };
}

// Change the payment terms of an issued invoice (Manager / Super Admin).
export async function changeInvoiceTerms(invoiceId: string, creditDays: number, reason: string): Promise<SaveResult & { dueDate?: string }> {
  await requireRole("super_admin", "manager");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("change_invoice_terms", { p_invoice_id: invoiceId, p_credit_days: creditDays, p_reason: reason });
  if (error) return { error: error.message };
  revalidatePath(`/sales/invoices/${invoiceId}`);
  revalidatePath("/payments/outstanding");
  return { ok: true, dueDate: data as string };
}

// Move an issued invoice's date (Manager / Super Admin); the due date follows.
export async function changeInvoiceDate(invoiceId: string, date: string, reason: string): Promise<{ ok?: boolean; error?: string }> {
  await requireRole("super_admin", "manager");
  const supabase = await createClient();
  const { error } = await supabase.rpc("change_invoice_date", { p_invoice_id: invoiceId, p_date: date, p_reason: reason });
  if (error) return { error: dbError(error) };
  revalidatePath(`/sales/invoices/${invoiceId}`);
  revalidatePath("/sales/invoices");
  revalidatePath("/payments/outstanding");
  return { ok: true };
}

export type InvoiceEditLine = { invoice_line_id?: string; product_id?: string; qty: number; unit_price: number | null; discount_pct: number };
export type InvoiceEditResult = {
  invoiceNo: string;
  oldTotal: number;
  newTotal: number;
  unpaidBefore: number;
  unpaid: number;
  creditBefore: number;
  credit: number;
  stock: { product_name: string; qty: number }[];
};

// Edit an issued invoice's items (Manager / Super Admin). The database recalculates
// the totals, moves stock if the goods have left, and re-applies payments.
export async function editInvoice(invoiceId: string, lines: InvoiceEditLine[], reason: string, overrideStock = false): Promise<{ ok?: boolean; error?: string; hint?: string; result?: InvoiceEditResult }> {
  await requireRole("super_admin", "manager");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("edit_invoice", { p_invoice_id: invoiceId, p_lines: lines, p_reason: reason, p_override_stock: overrideStock });
  if (error) return { error: dbError(error), hint: error.hint ?? undefined };
  const r = data as Record<string, unknown>;
  revalidatePath(`/sales/invoices/${invoiceId}`);
  revalidatePath("/sales/invoices");
  revalidatePath("/payments/outstanding");
  revalidatePath("/stock");
  return {
    ok: true,
    result: {
      invoiceNo: String(r.invoice_no),
      oldTotal: Number(r.old_total), newTotal: Number(r.new_total),
      unpaidBefore: Number(r.unpaid_before), unpaid: Number(r.unpaid),
      creditBefore: Number(r.credit_before), credit: Number(r.credit),
      stock: ((r.stock as { product_name: string; qty: number }[]) ?? []).map((s) => ({ product_name: s.product_name, qty: Number(s.qty) })),
    },
  };
}

// The lines of one invoice, for the quick view in the invoice list. Read with the
// user's own permissions (a salesman sees only his shops' invoices).
export type QuickViewLine = { id: string; product_name: string; sku: string; qty: number; unit_code: string; unit_price: number; price_mode: string; gst_rate: number; discount_pct: number; line_total: number };

export async function invoiceQuickView(invoiceId: string): Promise<{ lines?: QuickViewLine[]; error?: string }> {
  await requireRole("super_admin", "manager", "billing", "salesman", "warehouse");
  // Any 8-4-4-4-12 id: seeded and imported rows do not all carry a version digit.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(invoiceId)) return { error: "Invoice not found." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("invoice_lines")
    .select("id, product_name, sku, qty, unit_code, unit_price, price_mode, gst_rate, discount_pct, line_total")
    .eq("invoice_id", invoiceId)
    .order("line_no");
  if (error) return { error: dbError(error) ?? "Could not load the items." };
  return { lines: (data ?? []).map((l) => ({ ...l, qty: Number(l.qty), unit_price: Number(l.unit_price), gst_rate: Number(l.gst_rate), discount_pct: Number(l.discount_pct), line_total: Number(l.line_total) })) };
}

// Write off what is left on an invoice (Super Admin): a rupee or two after
// rounding, an item given as a gift, a shop that will not pay. The invoice and
// its GST stay as issued; only what the shop owes goes down.
export async function writeOffInvoice(invoiceId: string, amount: number, reason: WriteOffReason, note: string): Promise<SaveResult> {
  await requireRole("super_admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("write_off_invoice", { p_invoice_id: invoiceId, p_amount: amount, p_reason: reason, p_note: note.trim() || undefined });
  if (error) return { error: dbError(error) };
  revalidatePath(`/sales/invoices/${invoiceId}`);
  revalidatePath("/sales/invoices");
  revalidatePath("/payments/outstanding");
  return { ok: true };
}

export async function undoWriteOff(writeOffId: string, invoiceId: string, reason: string): Promise<SaveResult> {
  await requireRole("super_admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("undo_write_off", { p_write_off_id: writeOffId, p_reason: reason });
  if (error) return { error: dbError(error) };
  revalidatePath(`/sales/invoices/${invoiceId}`);
  revalidatePath("/sales/invoices");
  revalidatePath("/payments/outstanding");
  return { ok: true };
}
