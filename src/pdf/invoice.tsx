import { Document, Image, Page, Text, View } from "@react-pdf/renderer";
import { CompanyHeader, Footer, TableHead, TableRow, d, money, num, s, MUTED, ACCENT, type Col, type Company } from "./base";
import { amountInWords } from "@/lib/gst";
import { GST_STATES } from "@/lib/states";

export type InvoicePdfData = {
  company: Company;
  invoice: {
    invoice_no: string;
    invoice_date: string;
    due_date: string;
    credit_days: number;
    place_of_supply: string;
    is_igst: boolean;
    retailer_snapshot: Record<string, string | null>;
    subtotal: number;
    discount_total: number;
    taxable_total: number;
    cgst_total: number;
    sgst_total: number;
    igst_total: number;
    round_off: number;
    grand_total: number;
    status: string;
    cancel_reason: string | null;
  };
  /** Number the same invoice had in the previous system (Odoo), shown beside the DMS number. */
  previousRef?: string | null;
  lines: {
    line_no: number;
    product_name: string;
    sku: string;
    hsn_code: string | null;
    unit_code: string;
    qty: number;
    unit_price: number;
    price_mode: string;
    discount_pct: number;
    taxable_value: number;
    gst_rate: number;
    cgst: number;
    sgst: number;
    igst: number;
    line_total: number;
  }[];
  balance?: number;
  brand?: { name: string; color: string; logo: { data: Buffer; format: "png" | "jpg" } | null; gst?: boolean };
  title?: string;   // "TAX INVOICE" or "CREDIT NOTE"
  creditFor?: { invoiceNo: string; invoiceDate: string; reason: string | null }; // set for a credit note: the invoice it belongs to
  quotation?: { validUntil: string; salesman?: string | null }; // set for a quotation (estimate, not an invoice)
};

// One invoice (or credit note / quotation) as a PDF file.
export function InvoicePdf({ data }: { data: InvoicePdfData }) {
  return (
    <Document title={`${data.invoice.invoice_no}`} author={data.company.legal_name}>
      <InvoicePage data={data} />
    </Document>
  );
}

// Several invoices and credit notes in one file (a shop's GST bills of a month).
export function InvoiceBundlePdf({ items, title }: { items: InvoicePdfData[]; title: string }) {
  return (
    <Document title={title} author={items[0]?.company.legal_name}>
      {items.map((d, i) => <InvoicePage key={i} data={d} />)}
    </Document>
  );
}

// The pages of one document.
function InvoicePage({ data }: { data: InvoicePdfData }) {
  const { company, invoice: inv, lines } = data;
  const q = data.quotation;
  const credit = data.creditFor;
  const r = inv.retailer_snapshot;
  // GST document (CONQRETE): GSTINs, HSN, tax columns and HSN summary.
  // Non-GST brand (BLUEI): a plain invoice — no GSTIN, no tax columns.
  const gstDoc = (data.brand?.gst ?? true) || lines.some((l) => Number(l.gst_rate) > 0) || Number(inv.cgst_total) + Number(inv.sgst_total) + Number(inv.igst_total) > 0;
  const cols: Col[] = gstDoc ? [
    { label: "#", w: 0.35 },
    { label: "Product", w: 3.2 },
    { label: "HSN", w: 0.9 },
    { label: "Qty", w: 0.7, right: true },
    { label: "Rate", w: 1, right: true },
    { label: "Disc.", w: 0.6, right: true },
    { label: "Taxable", w: 1.1, right: true },
    { label: "GST", w: 0.6, right: true },
    ...(inv.is_igst ? [{ label: "IGST", w: 1, right: true }] : [{ label: "CGST", w: 0.9, right: true }, { label: "SGST", w: 0.9, right: true }]),
    { label: "Amount", w: 1.15, right: true },
  ] : [
    { label: "#", w: 0.35 },
    { label: "Product", w: 4.4 },
    { label: "Qty", w: 0.9, right: true },
    { label: "Rate", w: 1.1, right: true },
    { label: "Disc.", w: 0.7, right: true },
    { label: "Amount", w: 1.3, right: true },
  ];

  // HSN-wise tax summary (required on GST invoices)
  const hsn = new Map<string, { taxable: number; rate: number; cgst: number; sgst: number; igst: number }>();
  for (const l of lines) {
    const key = `${l.hsn_code ?? "—"}|${l.gst_rate}`;
    const h = hsn.get(key) ?? { taxable: 0, rate: Number(l.gst_rate), cgst: 0, sgst: 0, igst: 0 };
    h.taxable += Number(l.taxable_value); h.cgst += Number(l.cgst); h.sgst += Number(l.sgst); h.igst += Number(l.igst);
    hsn.set(key, h);
  }

  const totals: [string, string, boolean?][] = [
    ["Subtotal", money(inv.subtotal)],
    ...(Number(inv.discount_total) > 0 ? ([["Discount", "− " + money(inv.discount_total)]] as [string, string][]) : []),
    ...(gstDoc
      ? ([["Taxable value", money(inv.taxable_total)]] as [string, string][]).concat(inv.is_igst
        ? ([["IGST", money(inv.igst_total)]] as [string, string][])
        : ([["CGST", money(inv.cgst_total)], ["SGST", money(inv.sgst_total)]] as [string, string][]))
      : []),
    ...(Number(inv.round_off) !== 0 ? ([["Round off", money(inv.round_off)]] as [string, string][]) : []),
    [q ? "Quotation total" : credit ? "Credit total" : "Invoice total", money(inv.grand_total), true],
  ];

  return (
      <Page size="A4" style={s.page}>
        <CompanyHeader company={company} showGstin={gstDoc} title={q ? "QUOTATION" : data.title ?? (gstDoc ? "TAX INVOICE" : "INVOICE")} subtitle={q ? (gstDoc ? "Estimate — not a tax invoice" : "Estimate — not an invoice") : "Original for recipient"} />

        {data.brand && (
          <View style={[s.row, { alignItems: "center", justifyContent: "space-between", marginTop: -6, marginBottom: 10, paddingVertical: 5, paddingHorizontal: 8, borderLeftWidth: 4, borderLeftColor: data.brand.color, backgroundColor: "#f8fafc" }]}>
            <View style={[s.row, { alignItems: "center" }]}>
              {data.brand.logo
                // eslint-disable-next-line jsx-a11y/alt-text
                ? <Image src={data.brand.logo} style={{ height: 20, maxWidth: 90, objectFit: "contain", marginRight: 8 }} />
                : <Text style={{ fontSize: 11, fontWeight: 700, color: data.brand.color, marginRight: 8, letterSpacing: 1 }}>{data.brand.name}</Text>}
              <Text style={s.muted}>{data.brand.name} products</Text>
            </View>
            <Text style={[s.small, s.muted]}>Brand: {data.brand.name}</Text>
          </View>
        )}

        {inv.status === "cancelled" && (
          <View style={{ backgroundColor: "#fee2e2", padding: 6, marginBottom: 8 }}>
            <Text style={{ color: "#b91c1c", fontWeight: 700 }}>CANCELLED{inv.cancel_reason ? ` — ${inv.cancel_reason}` : ""}</Text>
          </View>
        )}

        <View style={[s.row, { gap: 8, marginBottom: 10 }]}>
          <View style={[s.box, { flex: 1.4 }]}>
            <Text style={[s.small, s.muted]}>{q ? "QUOTATION FOR" : credit ? "CREDIT TO" : "BILL TO"}</Text>
            <Text style={s.h2}>{r.shop_name}</Text>
            {r.owner_name && <Text>{r.owner_name}</Text>}
            {r.billing_address && <Text>{r.billing_address}</Text>}
            <Text>{[r.billing_city, r.billing_pincode].filter(Boolean).join(" - ")}</Text>
            <Text>Mobile: {r.mobile}</Text>
            {gstDoc && <Text style={s.bold}>GSTIN: {r.gstin ?? "Unregistered"}</Text>}
            <Text style={s.muted}>Retailer ID: {r.code}</Text>
          </View>
          <View style={[s.box, { flex: 1 }]}>
            <Text style={[s.small, s.muted]}>SHIP TO</Text>
            <Text style={s.bold}>{r.shop_name}</Text>
            <Text>{r.delivery_address ?? r.billing_address ?? ""}</Text>
            <Text>{[r.delivery_city ?? r.billing_city, r.delivery_pincode ?? r.billing_pincode].filter(Boolean).join(" - ")}</Text>
          </View>
          <View style={[s.box, { flex: 1 }]}>
            {q ? (
              <>
                <Meta k="Quote no." v={inv.invoice_no} bold />
                <Meta k="Date" v={d(inv.invoice_date)} />
                <Meta k="Valid until" v={d(q.validUntil)} bold />
                <Meta k="Payment terms" v={Number(inv.credit_days) === 0 ? "Cash" : `${inv.credit_days} days credit`} />
                {q.salesman && <Meta k="Salesman" v={q.salesman} />}
              </>
            ) : credit ? (
              <>
                <Meta k="Credit note no." v={inv.invoice_no} bold />
                <Meta k="Date" v={d(inv.invoice_date)} />
                <Meta k="Against invoice" v={credit.invoiceNo} bold />
                <Meta k="Invoice date" v={d(credit.invoiceDate)} />
              </>
            ) : (
              <>
                <Meta k="Invoice no." v={inv.invoice_no} bold />
                {data.previousRef && <Meta k="Odoo ref" v={data.previousRef} />}
                <Meta k="Invoice date" v={d(inv.invoice_date)} />
                <Meta k="Payment terms" v={Number(inv.credit_days) === 0 ? "Immediate" : `${inv.credit_days} days credit`} />
                <Meta k="Due date" v={d(inv.due_date)} bold />
              </>
            )}
            {gstDoc && <Meta k="Place of supply" v={`${inv.place_of_supply} ${GST_STATES[inv.place_of_supply] ?? ""}`} />}
            {gstDoc && <Meta k="Tax type" v={inv.is_igst ? "IGST (inter-state)" : "CGST + SGST"} />}
          </View>
        </View>

        <TableHead cols={cols} />
        {lines.map((l, i) => (
          <TableRow
            key={l.line_no}
            cols={cols}
            shade={i % 2 === 1}
            cells={gstDoc ? [
              l.line_no,
              `${l.product_name}\n${l.sku}`,
              l.hsn_code ?? "",
              `${num(l.qty)} ${l.unit_code}`,
              money(l.unit_price) + (l.price_mode === "inclusive" ? "*" : ""),
              Number(l.discount_pct) ? `${Number(l.discount_pct)}%` : "",
              money(l.taxable_value),
              `${Number(l.gst_rate)}%`,
              ...(inv.is_igst ? [money(l.igst)] : [money(l.cgst), money(l.sgst)]),
              money(l.line_total),
            ] : [
              l.line_no,
              `${l.product_name}\n${l.sku}`,
              `${num(l.qty)} ${l.unit_code}`,
              money(l.unit_price),
              Number(l.discount_pct) ? `${Number(l.discount_pct)}%` : "",
              money(l.line_total),
            ]}
          />
        ))}

        <View style={[s.row, { marginTop: 10, gap: 10 }]} wrap={false}>
          <View style={{ flex: 1.5 }}>
            <Text style={[s.small, s.muted]}>AMOUNT IN WORDS</Text>
            <Text style={[s.bold, { marginBottom: 8 }]}>{amountInWords(Number(inv.grand_total))}</Text>

            {q && (
              <Text style={[s.small, { marginBottom: 6 }]}>
                This is a quotation. The tax invoice is issued when the order is confirmed; prices and stock are confirmed at that time.
              </Text>
            )}
            {gstDoc && <Text style={[s.small, s.muted, { marginBottom: 2 }]}>HSN SUMMARY</Text>}
            {gstDoc && [...hsn.entries()].map(([key, h]) => (
              <Text key={key} style={s.small}>
                HSN {key.split("|")[0]} @ {h.rate}%: taxable {money(h.taxable)} ·{" "}
                {inv.is_igst ? `IGST ${money(h.igst)}` : `CGST ${money(h.cgst)} · SGST ${money(h.sgst)}`}
              </Text>
            ))}
            {gstDoc && lines.some((l) => l.price_mode === "inclusive") && (
              <Text style={[s.small, s.muted, { marginTop: 4 }]}>* Rate includes GST; taxable value shown after removing GST.</Text>
            )}
            {credit?.reason && (
              <View style={{ marginTop: 8 }}>
                <Text style={[s.small, s.muted]}>REASON</Text>
                <Text style={s.small}>{credit.reason}</Text>
              </View>
            )}
            {!credit && company.bank_details && (
              <View style={{ marginTop: 8 }}>
                <Text style={[s.small, s.muted]}>BANK DETAILS</Text>
                <Text style={s.small}>{company.bank_details}</Text>
              </View>
            )}
            {!credit && company.invoice_terms && (
              <View style={{ marginTop: 8 }}>
                <Text style={[s.small, s.muted]}>TERMS</Text>
                <Text style={s.small}>{company.invoice_terms}</Text>
              </View>
            )}
          </View>
          <View style={{ flex: 1 }}>
            {totals.map(([k, v, strong]) => (
              <View key={k} style={[s.row, { justifyContent: "space-between", paddingVertical: strong ? 5 : 2 }, strong ? { borderTopWidth: 1.5, borderTopColor: ACCENT, marginTop: 3 } : {}]}>
                <Text style={strong ? [s.bold, { fontSize: 11 }] : [{ color: MUTED }]}>{k}</Text>
                <Text style={strong ? [s.bold, { fontSize: 11 }] : []}>{v}</Text>
              </View>
            ))}
            {data.balance !== undefined && Number(data.balance) > 0 && Number(data.balance) < Number(inv.grand_total) && (
              <View style={[s.row, { justifyContent: "space-between", paddingVertical: 2 }]}>
                <Text style={{ color: MUTED }}>Balance due</Text>
                <Text style={s.bold}>{money(data.balance)}</Text>
              </View>
            )}
            <View style={{ marginTop: 28, alignItems: "flex-end" }}>
              <Text style={s.small}>For {company.legal_name}</Text>
              <Text style={[s.small, s.muted, { marginTop: 22 }]}>Authorised signatory</Text>
            </View>
          </View>
        </View>
        <Footer note={q ? `${inv.invoice_no} · Quotation — not a tax invoice.` : `${inv.invoice_no} · This is a computer generated ${credit ? "credit note" : "invoice"}.`} />
      </Page>
  );
}

function Meta({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return (
    <View style={[s.row, { justifyContent: "space-between", marginBottom: 1.5 }]}>
      <Text style={s.muted}>{k}</Text>
      <Text style={bold ? s.bold : {}}>{v}</Text>
    </View>
  );
}
