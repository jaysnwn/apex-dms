import "server-only";

import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

// GST filing for the CA (0046): one month of GST documents — CONQRETE's
// invoices, credit notes, purchase bills and returns to suppliers — and the
// GSTR-1 tables built from them. The screen, the Excel workbook and the GSTR-1
// file all come from build(), so they always agree.

export type RateRow = { rt: number; txval: number; camt: number; samt: number; iamt: number };
export type GstInvoice = {
  id: string; no: string; date: string; status: "issued" | "cancelled"; retailer_id: string; shop: string; city: string | null;
  gstin: string | null; pos: string; igst: boolean; taxable: number; cgst: number; sgst: number; igst_amt: number;
  round_off: number; total: number; cancel_reason: string | null; rates: RateRow[];
};
export type GstCreditNote = {
  id: string; no: string; date: string; status: "issued" | "cancelled"; reason: string | null; retailer_id: string;
  invoice_no: string; invoice_date: string; invoice_total: number; shop: string; gstin: string | null;
  pos: string; igst: boolean; taxable: number; cgst: number; sgst: number; igst_amt: number; total: number; rates: RateRow[];
};
export type HsnRow = { b2b: boolean; hsn: string; desc: string; uqc: string; qty: number; rt: number; txval: number; camt: number; samt: number; iamt: number };
export type GstPurchase = {
  id: string; no: string; bill_no: string; bill_date: string; supplier: string; gstin: string | null; state: string | null;
  igst: boolean; taxable: number; cgst: number; sgst: number; igst_amt: number; other: number; total: number;
};
export type GstPurchaseReturn = {
  id: string; no: string; date: string; bill_no: string; bill_date: string; supplier: string; gstin: string | null;
  igst: boolean; reason: string | null; taxable: number; cgst: number; sgst: number; igst_amt: number; total: number;
};
export type GstPeriodData = {
  from: string; to: string;
  company: { legal_name: string; gstin: string | null; state_code: string | null } | null;
  invoices: GstInvoice[]; credit_notes: GstCreditNote[]; hsn: HsnRow[];
  purchases: GstPurchase[]; purchase_returns: GstPurchaseReturn[];
};

// Inter-State invoices to unregistered buyers above this go invoice by invoice
// (B2C Large, Table 5) — ₹1 lakh from August 2024 (Notification 12/2024-CT).
export const B2CL_LIMIT = 100000;

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function currentMonth(): string {
  const now = new Date(Date.now() + 330 * 60_000); // India time
  return now.toISOString().slice(0, 7);
}

export function parseMonth(m: string | undefined | null): { month: string; from: string; to: string } | null {
  const x = MONTH_RE.exec(m ?? "");
  if (!x) return null;
  const y = Number(x[1]), mo = Number(x[2]);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { month: `${x[1]}-${x[2]}`, from: `${x[1]}-${x[2]}-01`, to: `${x[1]}-${x[2]}-${String(last).padStart(2, "0")}` };
}

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

const num = (v: unknown) => Number(v ?? 0);
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

// Loads the month (once per request) with the signed-in person's rights: the database lets only a
// CA, a Manager or the Super Admin read it, and only GST brands' documents.
export const loadGstMonth = cache(async (month: string): Promise<GstPeriodData | null> => {
  const p = parseMonth(month);
  if (!p) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ca_gst_period", { p_from: p.from, p_to: p.to });
  if (error) throw new Error(error.message);
  const d = data as unknown as GstPeriodData;
  const fixRates = (rs: RateRow[]) => rs.map((r) => ({ rt: num(r.rt), txval: num(r.txval), camt: num(r.camt), samt: num(r.samt), iamt: num(r.iamt) }));
  return {
    ...d,
    invoices: d.invoices.map((i) => ({ ...i, taxable: num(i.taxable), cgst: num(i.cgst), sgst: num(i.sgst), igst_amt: num(i.igst_amt), round_off: num(i.round_off), total: num(i.total), rates: fixRates(i.rates) })),
    credit_notes: d.credit_notes.map((c) => ({ ...c, invoice_total: num(c.invoice_total), taxable: num(c.taxable), cgst: num(c.cgst), sgst: num(c.sgst), igst_amt: num(c.igst_amt), total: num(c.total), rates: fixRates(c.rates) })),
    hsn: d.hsn.map((h) => ({ ...h, qty: num(h.qty), rt: num(h.rt), txval: num(h.txval), camt: num(h.camt), samt: num(h.samt), iamt: num(h.iamt) })),
    purchases: d.purchases.map((x) => ({ ...x, taxable: num(x.taxable), cgst: num(x.cgst), sgst: num(x.sgst), igst_amt: num(x.igst_amt), other: num(x.other), total: num(x.total) })),
    purchase_returns: d.purchase_returns.map((x) => ({ ...x, taxable: num(x.taxable), cgst: num(x.cgst), sgst: num(x.sgst), igst_amt: num(x.igst_amt), total: num(x.total) })),
  };
});

// ---------------------------------------------------------------------------
// Sorting into GSTR-1 tables
// ---------------------------------------------------------------------------
export type B2csRow = { pos: string; rt: number; sply_ty: "INTRA" | "INTER"; txval: number; camt: number; samt: number; iamt: number };
export type DocSeries = { doc_num: number; doc_typ: string; from: string; to: string; totnum: number; cancel: number; net_issue: number };
export type Totals = { count: number; taxable: number; cgst: number; sgst: number; igst: number; total: number };

export type GstBuild = {
  b2b: GstInvoice[];          // issued, shop has a GST number (Table 4)
  b2cl: GstInvoice[];         // issued, unregistered, inter-State, above ₹1 lakh (Table 5)
  b2c: GstInvoice[];          // issued, unregistered, the rest (Table 7, consolidated)
  cancelled: GstInvoice[];
  cdnr: GstCreditNote[];      // credit notes to registered shops (Table 9B)
  cdnur: GstCreditNote[];     // credit notes against B2C Large invoices (Table 9B)
  cnB2c: GstCreditNote[];     // credit notes to unregistered shops: reduce Table 7
  b2cs: B2csRow[];            // Table 7 rows: B2C sales less B2C credit notes, by place and rate
  hsnB2b: HsnRow[];
  hsnB2c: HsnRow[];
  docs: DocSeries[];          // Table 13
  warnings: string[];
  totals: { b2b: Totals; b2c: Totals; cdnr: Totals; cnB2c: Totals; purchases: Totals; returns: Totals };
};

function total<T extends { taxable: number; cgst: number; sgst: number; igst_amt: number; total: number }>(rows: T[]): Totals {
  return rows.reduce((t, r) => ({
    count: t.count + 1, taxable: r2(t.taxable + r.taxable), cgst: r2(t.cgst + r.cgst), sgst: r2(t.sgst + r.sgst),
    igst: r2(t.igst + r.igst_amt), total: r2(t.total + r.total),
  }), { count: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 });
}

// Document numbers run as one series per prefix (CQ/26-27/00062 → "CQ/26-27/").
function series(nos: { no: string; cancelled: boolean }[], doc_num: number, doc_typ: string): DocSeries[] {
  const groups = new Map<string, { no: string; n: number; cancelled: boolean }[]>();
  for (const d of nos) {
    const m = /^(.*?)(\d+)$/.exec(d.no);
    const prefix = m ? m[1] : d.no;
    const list = groups.get(prefix) ?? [];
    list.push({ no: d.no, n: m ? Number(m[2]) : 0, cancelled: d.cancelled });
    groups.set(prefix, list);
  }
  return [...groups.values()].map((list) => {
    list.sort((a, b) => a.n - b.n || a.no.localeCompare(b.no));
    const cancel = list.filter((x) => x.cancelled).length;
    return { doc_num, doc_typ, from: list[0].no, to: list[list.length - 1].no, totnum: list.length, cancel, net_issue: list.length - cancel };
  });
}

export function build(d: GstPeriodData): GstBuild {
  const issued = d.invoices.filter((i) => i.status === "issued");
  const b2b = issued.filter((i) => i.gstin);
  const b2cl = issued.filter((i) => !i.gstin && i.igst && i.total > B2CL_LIMIT);
  const b2c = issued.filter((i) => !i.gstin && !(i.igst && i.total > B2CL_LIMIT));
  const cancelled = d.invoices.filter((i) => i.status === "cancelled");

  // A ₹0 credit note (a free item that came back, 0062) has no value or tax to
  // report; it still counts as an issued document below.
  const cns = d.credit_notes.filter((c) => c.status === "issued" && c.total !== 0);
  const cdnr = cns.filter((c) => c.gstin);
  const cdnur = cns.filter((c) => !c.gstin && c.igst && c.invoice_total > B2CL_LIMIT);
  const cnB2c = cns.filter((c) => !c.gstin && !(c.igst && c.invoice_total > B2CL_LIMIT));

  const warnings: string[] = [];
  const key = (pos: string, rt: number, igst: boolean) => `${pos}|${rt}|${igst ? "INTER" : "INTRA"}`;
  const acc = new Map<string, B2csRow>();
  const add = (pos: string, igst: boolean, r: RateRow, sign: 1 | -1) => {
    const k = key(pos, r.rt, igst);
    const row = acc.get(k) ?? { pos, rt: r.rt, sply_ty: igst ? "INTER" : "INTRA", txval: 0, camt: 0, samt: 0, iamt: 0 };
    row.txval = r2(row.txval + sign * r.txval); row.camt = r2(row.camt + sign * r.camt);
    row.samt = r2(row.samt + sign * r.samt); row.iamt = r2(row.iamt + sign * r.iamt);
    acc.set(k, row);
  };
  for (const i of b2c) for (const r of i.rates) add(i.pos, i.igst, r, 1);
  for (const c of cnB2c) for (const r of c.rates) add(c.pos, c.igst, r, -1);
  const b2cs = [...acc.values()].filter((r) => r.txval !== 0 || r.camt !== 0 || r.samt !== 0 || r.iamt !== 0)
    .sort((a, b) => a.pos.localeCompare(b.pos) || a.rt - b.rt);
  for (const r of b2cs) if (r.txval < 0) warnings.push(`B2C returns are more than B2C sales for place ${r.pos} at ${r.rt}%: enter that row on the portal by hand.`);

  const hsnB2b = d.hsn.filter((h) => h.b2b && (h.qty !== 0 || h.txval !== 0));
  const hsnB2c = d.hsn.filter((h) => !h.b2b && (h.qty !== 0 || h.txval !== 0));
  for (const h of [...hsnB2b, ...hsnB2c]) {
    if (!h.hsn) warnings.push(`${h.desc} has no HSN code: add it to the product before filing.`);
    if (h.qty < 0) warnings.push(`HSN ${h.hsn} at ${h.rt}% has more returned than sold this month: the portal does not take a negative quantity.`);
  }

  const docs = [
    ...series(d.invoices.map((i) => ({ no: i.no, cancelled: i.status === "cancelled" })), 1, "Invoices for outward supply"),
    ...series(d.credit_notes.map((c) => ({ no: c.no, cancelled: c.status === "cancelled" })), 5, "Credit Note"),
  ];
  for (const x of docs) {
    const a = Number(/(\d+)$/.exec(x.from)?.[1] ?? 0), z = Number(/(\d+)$/.exec(x.to)?.[1] ?? 0);
    const missing = z - a + 1 - x.totnum;
    if (missing > 0) warnings.push(`${x.from} to ${x.to}: ${missing} number${missing === 1 ? " is" : "s are"} not in this list. They are dated in another month or belong to a non-GST brand's bills in the same series. Check the documents issued table.`);
  }

  return {
    b2b, b2cl, b2c, cancelled, cdnr, cdnur, cnB2c, b2cs, hsnB2b, hsnB2c, docs, warnings: [...new Set(warnings)],
    totals: {
      b2b: total(b2b), b2c: total([...b2c, ...b2cl]), cdnr: total(cdnr), cnB2c: total([...cnB2c, ...cdnur]),
      purchases: total(d.purchases), returns: total(d.purchase_returns),
    },
  };
}

// ---------------------------------------------------------------------------
// GSTR-1 file for the portal (Returns → GSTR-1 → Prepare offline → Upload)
// ---------------------------------------------------------------------------
const dmy = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
const UQC: Record<string, string> = { PCS: "PCS", NOS: "NOS", BOX: "BOX", SET: "SET", PAC: "PAC", PKT: "PAC", KG: "KGS", KGS: "KGS", MTR: "MTR" };
const uqc = (u: string) => UQC[(u ?? "").toUpperCase()] ?? "OTH";

function items(rates: RateRow[], igst: boolean) {
  return rates.map((r, i) => ({
    num: i + 1,
    itm_det: igst
      ? { txval: r2(r.txval), rt: r.rt, iamt: r2(r.iamt), csamt: 0 }
      : { txval: r2(r.txval), rt: r.rt, camt: r2(r.camt), samt: r2(r.samt), csamt: 0 },
  }));
}

function byKey<T>(rows: T[], k: (r: T) => string) {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(k(r), [...(m.get(k(r)) ?? []), r]);
  return m;
}

function hsnRows(rows: HsnRow[]) {
  return rows.map((h, i) => ({
    hsn_sc: h.hsn, num: i + 1, desc: (h.desc ?? "").slice(0, 30), uqc: uqc(h.uqc), qty: h.qty, rt: h.rt,
    txval: r2(h.txval), iamt: r2(h.iamt), camt: r2(h.camt), samt: r2(h.samt), csamt: 0,
  }));
}

export function gstr1Json(d: GstPeriodData, b: GstBuild) {
  const fp = `${d.from.slice(5, 7)}${d.from.slice(0, 4)}`;
  const out: Record<string, unknown> = { gstin: d.company?.gstin ?? "", fp };

  if (b.b2b.length) {
    out.b2b = [...byKey(b.b2b, (i) => i.gstin!).entries()].map(([ctin, list]) => ({
      ctin,
      inv: list.map((i) => ({ inum: i.no, idt: dmy(i.date), val: r2(i.total), pos: i.pos, rchrg: "N", inv_typ: "R", itms: items(i.rates, i.igst) })),
    }));
  }
  if (b.b2cl.length) {
    out.b2cl = [...byKey(b.b2cl, (i) => i.pos).entries()].map(([pos, list]) => ({
      pos,
      inv: list.map((i) => ({ inum: i.no, idt: dmy(i.date), val: r2(i.total), itms: items(i.rates, true) })),
    }));
  }
  const b2cs = b.b2cs.filter((r) => r.txval >= 0);
  if (b2cs.length) {
    out.b2cs = b2cs.map((r) => r.sply_ty === "INTER"
      ? { sply_ty: r.sply_ty, rt: r.rt, typ: "OE", pos: r.pos, txval: r.txval, iamt: r.iamt, csamt: 0 }
      : { sply_ty: r.sply_ty, rt: r.rt, typ: "OE", pos: r.pos, txval: r.txval, camt: r.camt, samt: r.samt, csamt: 0 });
  }
  if (b.cdnr.length) {
    out.cdnr = [...byKey(b.cdnr, (c) => c.gstin!).entries()].map(([ctin, list]) => ({
      ctin,
      nt: list.map((c) => ({ ntty: "C", nt_num: c.no, nt_dt: dmy(c.date), pos: c.pos, rchrg: "N", inv_typ: "R", val: r2(c.total), itms: items(c.rates, c.igst) })),
    }));
  }
  if (b.cdnur.length) {
    out.cdnur = b.cdnur.map((c) => ({ typ: "B2CL", ntty: "C", nt_num: c.no, nt_dt: dmy(c.date), pos: c.pos, val: r2(c.total), itms: items(c.rates, true) }));
  }
  out.hsn = { hsn_b2b: hsnRows(b.hsnB2b.filter((h) => h.qty >= 0)), hsn_b2c: hsnRows(b.hsnB2c.filter((h) => h.qty >= 0)) };
  const docKinds = byKey(b.docs, (x) => String(x.doc_num));
  out.doc_issue = {
    doc_det: [...docKinds.entries()].map(([n, list]) => ({
      doc_num: Number(n), doc_typ: list[0].doc_typ,
      docs: list.map((x, i) => ({ num: i + 1, from: x.from, to: x.to, totnum: x.totnum, cancel: x.cancel, net_issue: x.net_issue })),
    })),
  };
  return out;
}

// ---------------------------------------------------------------------------
// Excel workbook for the CA
// ---------------------------------------------------------------------------
export async function gstWorkbook(d: GstPeriodData, b: GstBuild, month: string): Promise<Buffer> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = d.company?.legal_name ?? "DMS";
  const money = "#,##0.00";

  type Col = { header: string; key: string; width?: number; money?: boolean };
  const sheet = (name: string, cols: Col[], rows: Record<string, unknown>[], totalKeys: string[] = []) => {
    const ws = wb.addWorksheet(name);
    ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width ?? Math.max(12, c.header.length + 3), style: c.money ? { numFmt: money } : {} }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    for (const r of rows) ws.addRow(r);
    if (rows.length && totalKeys.length) {
      const t: Record<string, unknown> = { [cols[0].key]: "Total" };
      for (const k of totalKeys) t[k] = r2(rows.reduce((s, r) => s + Number(r[k] ?? 0), 0));
      const row = ws.addRow(t);
      row.font = { bold: true };
    }
    return ws;
  };
  const amounts: Col[] = [
    { header: "Taxable value", key: "taxable", money: true, width: 15 }, { header: "CGST", key: "cgst", money: true },
    { header: "SGST", key: "sgst", money: true }, { header: "IGST", key: "igst_amt", money: true }, { header: "Total", key: "total", money: true, width: 15 },
  ];
  const amountKeys = ["taxable", "cgst", "sgst", "igst_amt", "total"];

  // Summary
  const s = wb.addWorksheet("Summary");
  s.columns = [{ width: 44 }, { width: 10 }, { width: 16 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 16 }];
  s.addRow([`${d.company?.legal_name ?? ""} — GST ${monthLabel(month)}`]).font = { bold: true, size: 13 };
  s.addRow([`GSTIN ${d.company?.gstin ?? "not set"} · GST brands' documents only (non-GST brands are left out)`]);
  s.addRow([]);
  s.addRow(["", "Count", "Taxable value", "CGST", "SGST", "IGST", "Total"]).font = { bold: true };
  const line = (label: string, t: Totals) => s.addRow([label, t.count, t.taxable, t.cgst, t.sgst, t.igst, t.total]);
  line("Sales to shops with GST number (B2B)", b.totals.b2b);
  line("Sales to shops without GST number (B2C)", b.totals.b2c);
  line("Credit notes — shops with GST number", b.totals.cdnr);
  line("Credit notes — shops without GST number", b.totals.cnB2c);
  s.addRow(["Cancelled invoices", b.cancelled.length]);
  line("Purchase bills (input GST)", b.totals.purchases);
  line("Returns to suppliers", b.totals.returns);
  for (let r = 5; r <= 11; r++) for (let c = 3; c <= 7; c++) s.getCell(r, c).numFmt = money;
  if (b.warnings.length) {
    s.addRow([]);
    s.addRow(["Check before filing"]).font = { bold: true };
    for (const w of b.warnings) s.addRow([w]);
  }

  const invCols: Col[] = [
    { header: "Invoice", key: "no", width: 18 }, { header: "Date", key: "date", width: 12 }, { header: "Shop", key: "shop", width: 30 },
    { header: "GSTIN", key: "gstin", width: 18 }, { header: "Place of supply", key: "pos" }, ...amounts,
  ];
  sheet("B2B", invCols, b.b2b.map((i) => ({ ...i, date: dmy(i.date) })), amountKeys);
  sheet("B2C invoices", invCols.filter((c) => c.key !== "gstin"), [...b.b2c, ...b.b2cl].map((i) => ({ ...i, date: dmy(i.date) })), amountKeys);
  sheet("B2CS", [
    { header: "Place of supply", key: "pos" }, { header: "Type", key: "sply_ty" }, { header: "Rate %", key: "rt" },
    { header: "Taxable value", key: "txval", money: true, width: 15 }, { header: "CGST", key: "camt", money: true },
    { header: "SGST", key: "samt", money: true }, { header: "IGST", key: "iamt", money: true },
  ], b.b2cs, ["txval", "camt", "samt", "iamt"]);
  if (b.b2cl.length) sheet("B2CL", invCols.filter((c) => c.key !== "gstin"), b.b2cl.map((i) => ({ ...i, date: dmy(i.date) })), amountKeys);
  const cnCols: Col[] = [
    { header: "Credit note", key: "no", width: 18 }, { header: "Date", key: "date", width: 12 }, { header: "Against invoice", key: "invoice_no", width: 18 },
    { header: "Invoice date", key: "invoice_date", width: 12 }, { header: "Shop", key: "shop", width: 30 }, { header: "GSTIN", key: "gstin", width: 18 },
    { header: "Place of supply", key: "pos" }, ...amounts, { header: "Reason", key: "reason", width: 30 },
  ];
  const cnRow = (c: GstCreditNote) => ({ ...c, date: dmy(c.date), invoice_date: dmy(c.invoice_date) });
  sheet("CDNR", cnCols, b.cdnr.map(cnRow), amountKeys);
  sheet("Credit notes B2C", cnCols.filter((c) => c.key !== "gstin"), [...b.cnB2c, ...b.cdnur].map(cnRow), amountKeys);
  const hsnCols: Col[] = [
    { header: "HSN", key: "hsn" }, { header: "Description", key: "desc", width: 30 }, { header: "UQC", key: "uqcCode" },
    { header: "Quantity", key: "qty" }, { header: "Rate %", key: "rt" }, { header: "Taxable value", key: "txval", money: true, width: 15 },
    { header: "IGST", key: "iamt", money: true }, { header: "CGST", key: "camt", money: true }, { header: "SGST", key: "samt", money: true },
  ];
  sheet("HSN B2B", hsnCols, b.hsnB2b.map((h) => ({ ...h, uqcCode: uqc(h.uqc) })), ["qty", "txval", "iamt", "camt", "samt"]);
  sheet("HSN B2C", hsnCols, b.hsnB2c.map((h) => ({ ...h, uqcCode: uqc(h.uqc) })), ["qty", "txval", "iamt", "camt", "samt"]);
  sheet("Documents issued", [
    { header: "Nature of document", key: "doc_typ", width: 30 }, { header: "From", key: "from", width: 18 }, { header: "To", key: "to", width: 18 },
    { header: "Total", key: "totnum" }, { header: "Cancelled", key: "cancel" }, { header: "Net issued", key: "net_issue" },
  ], b.docs);
  sheet("Cancelled invoices", [
    { header: "Invoice", key: "no", width: 18 }, { header: "Date", key: "date", width: 12 }, { header: "Shop", key: "shop", width: 30 },
    { header: "GSTIN", key: "gstin", width: 18 }, { header: "Total", key: "total", money: true, width: 15 }, { header: "Reason", key: "cancel_reason", width: 30 },
  ], b.cancelled.map((i) => ({ ...i, date: dmy(i.date) })));
  sheet("Purchases", [
    { header: "Supplier bill", key: "bill_no", width: 18 }, { header: "Bill date", key: "bill_date", width: 12 }, { header: "Supplier", key: "supplier", width: 30 },
    { header: "Supplier GSTIN", key: "gstin", width: 18 }, { header: "Our ref.", key: "no", width: 16 }, ...amounts.slice(0, 4),
    { header: "Other / round off", key: "other", money: true, width: 16 }, { header: "Total", key: "total", money: true, width: 15 },
  ], d.purchases.map((p) => ({ ...p, bill_date: dmy(p.bill_date) })), [...amountKeys, "other"]);
  sheet("Returns to suppliers", [
    { header: "Return", key: "no", width: 16 }, { header: "Date", key: "date", width: 12 }, { header: "Supplier bill", key: "bill_no", width: 18 },
    { header: "Supplier", key: "supplier", width: 30 }, { header: "Supplier GSTIN", key: "gstin", width: 18 }, ...amounts,
    { header: "Reason", key: "reason", width: 30 },
  ], d.purchase_returns.map((p) => ({ ...p, date: dmy(p.date) })), amountKeys);

  return Buffer.from(await wb.xlsx.writeBuffer());
}
