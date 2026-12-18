import "server-only";

import { renderToBuffer } from "@react-pdf/renderer";
import { createClient } from "@/lib/supabase/server";
import { registerFonts, type Company } from "./base";
import { InvoiceBundlePdf, InvoicePdf, type InvoicePdfData } from "./invoice";
import { DeliveryNotePdf, PickingPdf, PurchasePdf, ReceiptPdf, ReplacementPdf, type PurchasePdfData } from "./documents";
import { AccountStatementPdf } from "./account-statement";
import { SCOPE_LABEL, readPeriod, statementFilename, type StatementScope } from "@/lib/account-statement";
import { statementEntries, statementShops, statementSubject } from "@/lib/account-statement-data";
import { getSession } from "@/lib/auth";
import { todayIST } from "@/lib/gst";

import type { PdfKind } from "./kinds";
import type { Tables } from "@/lib/supabase/database.types";
import { getCompanyLogoFile } from "@/lib/branding";
import { fetchMedia } from "@/lib/media";
import { brandTone } from "@/lib/brand-style";
import { RETURN_CONDITION } from "@/lib/status";
import { allRows } from "@/lib/all-rows";
import { cachedFile } from "@/lib/file-cache";
export type { PdfKind };

export type RenderedPdf = { buffer: Buffer; filename: string; phone?: string; shareText: string };

const safe = (s: string) => s.replace(/[^A-Za-z0-9-]+/g, "_");

async function company(db?: Db, tenantId?: string): Promise<Company> {
  const supabase = db ?? (await createClient());
  let q = supabase.from("company_settings").select("legal_name, gstin, state_code, address, phone, email, bank_details, invoice_terms");
  if (tenantId) q = q.eq("tenant_id", tenantId);
  const [{ data }, logo] = await Promise.all([q.single(), getCompanyLogoFile(db, tenantId)]);
  return { ...(data as Company), logo };
}

// Brand shown on sales documents (name, colour, logo). The seller stays APEX TRADING CO.
async function brandInfo(supabase: Awaited<ReturnType<typeof createClient>>, brandId: string | null | undefined): Promise<InvoicePdfData["brand"]> {
  if (!brandId) return undefined;
  const [{ data: b }, { count: taxed }] = await Promise.all([
    supabase.from("brands").select("name, code, logo_path").eq("id", brandId).maybeSingle(),
    // A brand whose products carry GST (CONQRETE) issues GST documents; a brand
    // whose products are all GST-free (BLUEI) issues plain invoices without a GSTIN.
    supabase.from("products").select("id", { count: "exact", head: true }).eq("brand_id", brandId).gt("gst_rate", 0),
  ]);
  if (!b) return undefined;
  let logo: { data: Buffer; format: "png" | "jpg" } | null = null;
  if (b.logo_path && /\.(png|jpe?g)$/i.test(b.logo_path)) {
    const path = b.logo_path as string;
    const data = await cachedFile(`product-images/${path}`, () => fetchMedia("product-images", path));
    if (data) logo = { data, format: /\.png$/i.test(path) ? "png" : "jpg" };
  }
  return { name: b.name, color: brandTone(b.code).hex, logo, gst: (taxed ?? 0) > 0 };
}

const INV_LINE_COLS =
  "id, line_no, product_name, sku, hsn_code, unit_code, qty, unit_price, price_mode, discount_pct, taxable_value, gst_rate, cgst, sgst, igst, line_total";

type Db = Awaited<ReturnType<typeof createClient>>;
type InvoiceRow = Tables<"invoices">;
type CreditNoteRow = Tables<"credit_notes">;

// What an invoice PDF prints, loaded with the given client.
async function invoiceData(supabase: Db, co: Company, inv: InvoiceRow): Promise<InvoicePdfData> {
  const brandP = brandInfo(supabase, inv.brand_id);
  const [{ data: lines }, { data: bal }, { data: ord }] = await Promise.all([
    supabase.from("invoice_lines").select(INV_LINE_COLS).eq("invoice_id", inv.id).order("line_no"),
    supabase.from("invoice_balances").select("balance").eq("invoice_id", inv.id).maybeSingle(),
    inv.order_id ? supabase.from("orders").select("notes").eq("id", inv.order_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  // Invoices carried over from Odoo keep their old number in the order note ("Odoo ref: INV/26-27/0045 (S00039)").
  const previousRef = /^Odoo ref: (\S+)/.exec(ord?.notes ?? "")?.[1] ?? null;
  return { company: co, invoice: inv, lines: lines ?? [], balance: bal?.balance, brand: await brandP, previousRef } as unknown as InvoicePdfData;
}

// What a credit note PDF prints, and the invoice it is against.
async function creditNoteData(supabase: Db, co: Company, cn: CreditNoteRow): Promise<{ data: InvoicePdfData; inv: InvoiceRow } | null> {
  const id = cn.id;

    const [{ data: inv }, { data: cls }] = await Promise.all([
      supabase.from("invoices").select("*").eq("id", cn.invoice_id).single(),
      supabase.from("credit_note_lines").select("invoice_line_id, qty, taxable_value, cgst, sgst, igst, line_total").eq("credit_note_id", id),
    ]);
    // The credit note names its invoice, so this row should always be there.
    // If it is not (the invoice was hidden from this user, or removed), stop
    // instead of printing a credit note with gaps where the invoice goes.
    if (!inv) return null;
    const lineIds = (cls ?? []).map((c) => c.invoice_line_id);
    const { data: ils } = lineIds.length ? await supabase.from("invoice_lines").select(INV_LINE_COLS).in("id", lineIds) : { data: [] };
    const ilMap = new Map((ils ?? []).map((l) => [l.id as string, l]));
    const lines = (cls ?? []).map((c, i) => {
      const il = ilMap.get(c.invoice_line_id)!;
      return { ...il, line_no: i + 1, qty: c.qty, taxable_value: c.taxable_value, cgst: c.cgst, sgst: c.sgst, igst: c.igst, line_total: c.line_total };
    });
    const data = {
      company: co,
      brand: await brandInfo(supabase, cn.brand_id ?? inv?.brand_id),
      title: "CREDIT NOTE",
      creditFor: { invoiceNo: inv.invoice_no, invoiceDate: inv.invoice_date, reason: cn.reason },
      invoice: {
        ...inv,
        invoice_no: cn.credit_note_no,
        invoice_date: cn.note_date,
        subtotal: cn.taxable_total,
        discount_total: 0,
        taxable_total: cn.taxable_total,
        cgst_total: cn.cgst_total,
        sgst_total: cn.sgst_total,
        igst_total: cn.igst_total,
        round_off: cn.round_off,
        grand_total: cn.grand_total,
        status: cn.status,
        cancel_reason: cn.reason,
      },
      lines,
    } as unknown as InvoicePdfData;
  return { data, inv };
}

// Loads data with the caller's permissions (RLS), then renders. Returns null if not visible.
// The CA portal passes its own client and business: the database has already
// said (ca_document_ok) that this one document may be shown to the CA.
export async function renderPdf(kind: PdfKind, id: string, params: URLSearchParams = new URLSearchParams(), opts?: { db: Db; tenantId: string }): Promise<RenderedPdf | null> {
  registerFonts();
  const supabase = opts?.db ?? (await createClient());
  const co = await company(opts?.db, opts?.tenantId);

  if (kind === "invoice") {
    const { data: inv } = await supabase.from("invoices").select("*").eq("id", id).maybeSingle();
    if (!inv) return null;
    const data = await invoiceData(supabase, co, inv);
    const buffer = await renderToBuffer(<InvoicePdf data={data} />);
    const snap = inv.retailer_snapshot as { shop_name: string; mobile: string };
    return {
      buffer,
      filename: `${safe(inv.invoice_no)}.pdf`,
      phone: snap.mobile,
      shareText: `Dear ${snap.shop_name}, your invoice ${inv.invoice_no} for ₹${Number(inv.grand_total).toLocaleString("en-IN")} is due on ${new Date(inv.due_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}. — ${co.legal_name}`,
    };
  }

  // A shop's GST bills of one month in one file: its issued invoices of GST
  // brands (CONQRETE), then its credit notes of the month. id = the shop,
  // ?month=2026-11. Loaded with the caller's own access, like every PDF here.
  if (kind === "gst-month") {
    const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(params.get("month") ?? "");
    if (!m) return null;
    const from = `${m[1]}-${m[2]}-01`;
    const to = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).toISOString().slice(0, 10);
    const [{ data: invs }, { data: cns }, { data: shop }] = await Promise.all([
      supabase.from("invoices").select("*").eq("retailer_id", id).eq("status", "issued").eq("is_opening", false)
        .gte("invoice_date", from).lte("invoice_date", to).order("invoice_date").order("invoice_no"),
      supabase.from("credit_notes").select("*").eq("retailer_id", id).eq("status", "issued")
        .gte("note_date", from).lte("note_date", to).order("note_date").order("credit_note_no"),
      supabase.from("retailers").select("shop_name, mobile").eq("id", id).maybeSingle(),
    ]);
    const gstBrand = new Map<string, boolean>();
    const isGst = async (brandId: string | null) => {
      if (!brandId) return false;
      if (!gstBrand.has(brandId)) gstBrand.set(brandId, (await brandInfo(supabase, brandId))?.gst ?? false);
      return gstBrand.get(brandId)!;
    };
    const items: InvoicePdfData[] = [];
    let total = 0;
    for (const inv of invs ?? []) {
      if (!(await isGst(inv.brand_id))) continue;
      items.push(await invoiceData(supabase, co, inv));
      total += Number(inv.grand_total);
    }
    const count = items.length;
    for (const cn of cns ?? []) {
      const got = await creditNoteData(supabase, co, cn);
      if (got && !got.inv.is_opening && (await isGst(cn.brand_id ?? got.inv.brand_id))) items.push(got.data);
    }
    if (items.length === 0 || !shop) return null;
    const monthName = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
    const buffer = await renderToBuffer(<InvoiceBundlePdf items={items} title={`GST invoices ${monthName} - ${shop.shop_name}`} />);
    return {
      buffer,
      filename: `${safe(`GST invoices ${m[1]}-${m[2]} ${shop.shop_name}`)}.pdf`,
      phone: shop.mobile ?? undefined,
      shareText: `Dear ${shop.shop_name}, your GST invoices for ${monthName}: ${count} bill${count === 1 ? "" : "s"}, total ₹${total.toLocaleString("en-IN")}. — ${co.legal_name}`,
    };
  }

  if (kind === "credit-note") {
    const { data: cn } = await supabase.from("credit_notes").select("*").eq("id", id).maybeSingle();
    if (!cn) return null;
    const got = await creditNoteData(supabase, co, cn);
    if (!got) return null;
    const { data, inv } = got;
    const buffer = await renderToBuffer(<InvoicePdf data={data} />);
    const snap = inv.retailer_snapshot as { shop_name: string; mobile: string };
    return { buffer, filename: `${safe(cn.credit_note_no)}.pdf`, phone: snap.mobile, shareText: `Credit note ${cn.credit_note_no} for ₹${Number(cn.grand_total).toLocaleString("en-IN")} against invoice ${inv.invoice_no}. — ${co.legal_name}` };
  }

  if (kind === "replacement") {
    const { data: rep } = await supabase.from("replacements").select("*").eq("id", id).maybeSingle();
    if (!rep) return null;
    const [{ data: r }, { data: items }, brand] = await Promise.all([
      supabase.from("retailers").select("shop_name, owner_name, code, mobile, billing_address, billing_city, billing_pincode").eq("id", rep.retailer_id).single(),
      supabase.from("returned_items").select("product_name, sku, unit_code, invoice_no, condition, problem, qty, given_qty, waiting_qty").eq("replacement_id", id).order("product_name").order("id"),
      brandInfo(supabase, rep.brand_id),
    ]);
    if (!r) return null;
    const lines = (items ?? []).map((i) => ({
      product_name: i.product_name ?? "", sku: i.sku ?? "", unit_code: i.unit_code ?? "", invoice_no: i.invoice_no ?? "",
      problem: i.problem ?? RETURN_CONDITION[i.condition ?? "not_stocked"].label, qty: Number(i.qty), given: Number(i.given_qty), waiting: Number(i.waiting_qty),
    }));
    const given = lines.reduce((t, l) => t + l.given, 0);
    const waiting = lines.reduce((t, l) => t + l.waiting, 0);
    const buffer = await renderToBuffer(<ReplacementPdf data={{
      company: co, replacement_no: rep.replacement_no, date: rep.replace_date, note: rep.note, lines,
      brand: brand ? { name: brand.name, gst: brand.gst ?? false } : null,
      shop: { shop_name: r.shop_name, owner_name: r.owner_name, mobile: r.mobile, code: r.code, address: r.billing_address, city: r.billing_city, pincode: r.billing_pincode },
    }} />);
    return {
      buffer,
      filename: `${safe(rep.replacement_no)}.pdf`,
      phone: r.mobile ?? undefined,
      shareText: `Dear ${r.shop_name}, replacement slip ${rep.replacement_no}: ${given > 0 ? `${given} new item${given === 1 ? "" : "s"} given` : "faulty item received"}${waiting > 0 ? `, ${waiting} pending until in stock` : ""}. No charge. — ${co.legal_name}`,
    };
  }

  if (kind === "receipt") {
    const { data: p } = await supabase.from("payments").select("*").eq("id", id).maybeSingle();
    if (!p) return null;
    const [{ data: r }, { data: allocs }, { data: who }] = await Promise.all([
      supabase.from("retailers").select("shop_name, code, mobile, billing_city").eq("id", p.retailer_id).single(),
      supabase.from("payment_allocations").select("amount, invoices(invoice_no, invoice_date)").eq("payment_id", id).not("invoice_id", "is", null),
      p.collected_by ? supabase.from("tenant_people").select("full_name").eq("id", p.collected_by).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const allocations = (allocs ?? []).map((a) => {
      const inv = a.invoices as unknown as { invoice_no: string; invoice_date: string };
      return { invoice_no: inv?.invoice_no ?? "", invoice_date: inv?.invoice_date ?? "", amount: Number(a.amount) };
    });
    const buffer = await renderToBuffer(<ReceiptPdf data={{ company: co, payment: p, retailer: r!, allocations, collectedBy: who?.full_name ?? null }} />);
    return {
      buffer,
      filename: `${safe(p.receipt_no)}.pdf`,
      phone: r?.mobile ?? undefined,
      shareText: `Received with thanks ₹${Number(p.amount).toLocaleString("en-IN")} from ${r?.shop_name} (receipt ${p.receipt_no}). — ${co.legal_name}`,
    };
  }

  if (kind === "statement" || kind === "town-statement" || kind === "route-statement" || kind === "territory-statement") {
    const scope: StatementScope = kind === "statement" ? "retailer" : kind === "town-statement" ? "town" : kind === "route-statement" ? "route" : "territory";
    // Town, route and territory statements are for office staff (the database refuses anyone else too).
    if (scope !== "retailer") {
      const session = await getSession();
      if (!session?.profile || !["super_admin", "manager", "billing"].includes(session.profile.role)) return null;
    }
    const today = todayIST();
    // An address without dates (the field apps) shows the last 90 days, as it always has.
    const { from, to } = readPeriod(params, today, new Date(Date.parse(params.get("to") || today) - 90 * 864e5).toISOString().slice(0, 10));
    const subject = await statementSubject(supabase, scope, id);
    if (!subject) return null;
    const [shops, entries] = await Promise.all([
      statementShops(supabase, scope, id, from, to),
      statementEntries(supabase, scope, id, from, to),
    ]);
    if (scope === "retailer" && shops.length === 0) return null;
    const buffer = await renderToBuffer(
      <AccountStatementPdf
        data={{ company: co, scope, subject, from, to, generatedAt: new Date().toISOString(), shops, entries, showIdle: params.get("idle") === "1" }}
      />
    );
    const shop = scope === "retailer" ? shops[0] : null;
    const closing = shop ? Number(shop.closing) : 0;
    return {
      buffer,
      filename: statementFilename(co.legal_name, scope, subject.name, from, to),
      phone: shop?.mobile ?? undefined,
      shareText: shop
        ? `Dear ${shop.shop_name}, your account statement up to ${to}: ${closing < 0 ? `in credit ₹${Math.abs(closing).toLocaleString("en-IN")}` : `outstanding ₹${closing.toLocaleString("en-IN")}`}. — ${co.legal_name}`
        : `${SCOPE_LABEL[scope]} statement — ${subject.name}, up to ${to}. — ${co.legal_name}`,
    };
  }

  if (kind === "delivery-note") {
    const ids = id.split(",").filter(Boolean).slice(0, 50);
    const { data: invs } = await supabase.from("invoices").select("id, invoice_no, invoice_date, retailer_snapshot, brand_id, status").in("id", ids);
    const open = (invs ?? []).filter((i) => i.status !== "cancelled");
    if (!open.length) return null;
    const [{ data: lines }, { data: brands }] = await Promise.all([
      allRows(() => supabase.from("invoice_lines").select("invoice_id, line_no, product_name, sku, hsn_code, unit_code, qty").in("invoice_id", open.map((i) => i.id)).order("line_no").order("id")),
      supabase.from("brands").select("id, name"),
    ]);
    const brandName = new Map((brands ?? []).map((b) => [b.id as string, b.name as string]));
    const order = new Map(ids.map((x, i) => [x, i]));
    const notes = [...open].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)).map((i) => {
      const r = i.retailer_snapshot as { shop_name: string; owner_name: string | null; mobile: string | null; code: string | null;
        billing_address: string | null; billing_city: string | null; billing_pincode: string | null;
        delivery_address: string | null; delivery_city: string | null; delivery_pincode: string | null };
      return {
        invoice_no: i.invoice_no as string,
        invoice_date: i.invoice_date as string,
        brand: i.brand_id ? brandName.get(i.brand_id) ?? null : null,
        shop: {
          shop_name: r.shop_name, owner_name: r.owner_name, mobile: r.mobile, code: r.code,
          address: r.delivery_address ?? r.billing_address, city: r.delivery_city ?? r.billing_city, pincode: r.delivery_pincode ?? r.billing_pincode,
        },
        lines: (lines ?? []).filter((l) => l.invoice_id === i.id).map((l) => ({
          product_name: l.product_name as string, sku: l.sku as string, hsn_code: l.hsn_code as string | null, unit_code: l.unit_code as string, qty: Number(l.qty),
        })),
      };
    });
    const buffer = await renderToBuffer(<DeliveryNotePdf data={{ company: co, notes }} />);
    const first = notes[0];
    const one = notes.length === 1;
    const snap = open[0].retailer_snapshot as { mobile?: string };
    return {
      buffer,
      filename: one ? `Delivery_note_${safe(first.invoice_no)}.pdf` : `Delivery_notes_${new Date().toISOString().slice(0, 10)}.pdf`,
      phone: one ? snap.mobile ?? undefined : undefined,
      shareText: one ? `Dear ${first.shop.shop_name}, delivery note for invoice ${first.invoice_no}. — ${co.legal_name}` : "Delivery notes",
    };
  }

  if (kind === "picking") {
    const ids = id.split(",").filter(Boolean).slice(0, 50);
    const { data: invs } = await supabase.from("invoices").select("id, invoice_no, retailer_snapshot").in("id", ids);
    if (!invs?.length) return null;
    const { data: lines } = await allRows(() => supabase.from("invoice_lines").select("invoice_id, product_id, product_name, sku, unit_code, qty").in("invoice_id", ids).order("id"));
    const pIds = [...new Set((lines ?? []).map((l) => l.product_id as string))];
    const { data: cat } = pIds.length ? await supabase.from("catalog").select("id, default_location_id").in("id", pIds) : { data: [] };
    const locIds = (cat ?? []).map((c) => c.default_location_id).filter(Boolean) as string[];
    const { data: locs } = locIds.length ? await supabase.from("warehouse_locations").select("id, code").in("id", locIds) : { data: [] };
    const locMap = new Map((locs ?? []).map((l) => [l.id as string, l.code as string]));
    const rackOf = new Map((cat ?? []).map((c) => [c.id as string, c.default_location_id ? locMap.get(c.default_location_id) ?? null : null]));
    const invNo = new Map(invs.map((i) => [i.id as string, i.invoice_no as string]));
    const grouped = new Map<string, { rack: string | null; product_name: string; sku: string; unit_code: string; qty: number; invoices: Set<string> }>();
    for (const l of lines ?? []) {
      const g = grouped.get(l.product_id) ?? { rack: rackOf.get(l.product_id) ?? null, product_name: l.product_name, sku: l.sku, unit_code: l.unit_code, qty: 0, invoices: new Set<string>() };
      g.qty += Number(l.qty);
      g.invoices.add((invNo.get(l.invoice_id) ?? "").split("/").pop() ?? "");
      grouped.set(l.product_id, g);
    }
    const items = [...grouped.values()]
      .map((g) => ({ ...g, invoices: [...g.invoices].join(", ") }))
      .sort((a, b) => (a.rack ?? "~").localeCompare(b.rack ?? "~") || a.product_name.localeCompare(b.product_name));
    const { data: wh } = await supabase.from("warehouses").select("name").eq("id", params.get("warehouse") ?? "").maybeSingle();
    const buffer = await renderToBuffer(
      <PickingPdf
        data={{
          company: co,
          warehouse: wh?.name ?? "Warehouse",
          invoices: invs.map((i) => {
            const s = i.retailer_snapshot as { shop_name: string; billing_city: string | null };
            return { invoice_no: i.invoice_no, shop_name: s.shop_name, city: s.billing_city };
          }),
          items,
        }}
      />
    );
    return { buffer, filename: `Picking_list_${new Date().toISOString().slice(0, 10)}.pdf`, shareText: "Picking list" };
  }

  if (kind === "quotation") {
    const { data: o } = await supabase
      .from("orders")
      .select("*, retailers(code, shop_name, owner_name, mobile, gstin, billing_address, billing_city, billing_pincode, billing_state_code, delivery_address, delivery_city, delivery_pincode)")
      .eq("id", id)
      .maybeSingle();
    if (!o) return null;
    const brandP = brandInfo(supabase, o.brand_id);
    const [{ data: lines }, { data: sm }] = await Promise.all([
      supabase.from("order_lines").select("line_no, product_id, qty, unit_price, price_mode, discount_pct, taxable_value, gst_rate, tax_amount, line_total").eq("order_id", id).order("line_no"),
      o.salesman_id ? supabase.from("tenant_people").select("full_name").eq("id", o.salesman_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    // Product details come from the catalogue view: salesmen cannot read the products table (it holds costs).
    const pids = [...new Set((lines ?? []).map((l) => l.product_id as string))];
    const { data: prods } = pids.length ? await supabase.from("catalog").select("id, name, sku, hsn_code, unit_code").in("id", pids) : { data: [] };
    const pMap = new Map((prods ?? []).map((p) => [p.id as string, p]));
    const r = o.retailers as unknown as Record<string, string | null>;
    const igst = (r.billing_state_code ?? co.state_code) !== (co.state_code ?? "27");
    const split = (tax: number) => (igst ? { cgst: 0, sgst: 0, igst: tax } : { cgst: Math.round((tax / 2) * 100) / 100, sgst: tax - Math.round((tax / 2) * 100) / 100, igst: 0 });
    const qLines = (lines ?? []).map((l) => {
      const pr = pMap.get(l.product_id) ?? { name: "Product", sku: "", hsn_code: null, unit_code: "PCS" };
      return { ...l, product_name: pr.name, sku: pr.sku, hsn_code: pr.hsn_code, unit_code: pr.unit_code, ...split(Number(l.tax_amount)) };
    });
    const created = new Date(new Date(o.created_at).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    const validUntil = new Date(Date.parse(created) + 7 * 864e5).toISOString().slice(0, 10);
    const tax = qLines.reduce((t, l) => ({ cgst: t.cgst + l.cgst, sgst: t.sgst + l.sgst, igst: t.igst + l.igst }), { cgst: 0, sgst: 0, igst: 0 });
    const data = {
      company: co,
      brand: await brandP,
      quotation: { validUntil, salesman: (sm as { full_name: string } | null)?.full_name ?? null },
      invoice: {
        invoice_no: o.order_no,
        invoice_date: created,
        due_date: validUntil,
        credit_days: o.credit_days,
        place_of_supply: r.billing_state_code ?? co.state_code,
        is_igst: igst,
        retailer_snapshot: { ...r, state_code: r.billing_state_code },
        subtotal: o.subtotal,
        discount_total: o.discount_total,
        taxable_total: o.taxable_total,
        cgst_total: tax.cgst,
        sgst_total: tax.sgst,
        igst_total: tax.igst,
        round_off: o.round_off,
        grand_total: o.grand_total,
        status: o.status === "cancelled" ? "cancelled" : "issued",
        cancel_reason: o.cancel_reason,
      },
      lines: qLines,
    } as unknown as InvoicePdfData;
    const buffer = await renderToBuffer(<InvoicePdf data={data} />);
    return {
      buffer,
      filename: `Quotation_${safe(o.order_no)}.pdf`,
      phone: r.mobile ?? undefined,
      shareText: `Dear ${r.shop_name}, here is your quotation ${o.order_no} for ₹${Number(o.grand_total).toLocaleString("en-IN")} (incl. GST), valid until ${new Date(validUntil).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}. Thank you for your order. — ${co.legal_name}`,
    };
  }

  if (kind === "purchase-order") {
    const { data: p } = await supabase.from("purchases").select("*, suppliers(name, gstin, address, city, mobile), warehouses(name, address)").eq("id", id).maybeSingle();
    if (!p) return null;
    const { data: lines } = await supabase
      .from("purchase_lines")
      .select("qty, unit_cost, cost_mode, discount_pct, taxable_value, gst_rate, line_total, products(name, sku, hsn_code, unit_code)")
      .eq("purchase_id", id)
      .order("line_no");
    const sup = p.suppliers as unknown as PurchasePdfData["supplier"];
    const data: PurchasePdfData = {
      company: co,
      purchase: p as PurchasePdfData["purchase"],
      supplier: sup,
      warehouse: p.warehouses as unknown as PurchasePdfData["warehouse"],
      lines: (lines ?? []).map((l) => {
        const pr = l.products as unknown as { name: string; sku: string; hsn_code: string | null; unit_code: string };
        return { ...l, product_name: pr.name, sku: pr.sku, hsn_code: pr.hsn_code, unit_code: pr.unit_code } as PurchasePdfData["lines"][number];
      }),
    };
    const buffer = await renderToBuffer(<PurchasePdf data={data} />);
    return {
      buffer,
      filename: `${safe(p.purchase_no)}.pdf`,
      phone: sup.mobile ?? undefined,
      shareText: p.status === "received"
        ? `${sup.name}: our purchase record ${p.purchase_no} for your bill ${p.supplier_bill_no}. — ${co.legal_name}`
        : `Dear ${sup.name}, please find our purchase order ${p.purchase_no}${p.expected_date ? `, required by ${new Date(p.expected_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}` : ""}. — ${co.legal_name}`,
    };
  }

  return null;
}
