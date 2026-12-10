import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getCompanyName } from "@/lib/branding";
import { getCatalogue, getOutlets } from "../../../data";
import { OrderFlow, type EditQuote } from "../../../order/order-flow";

export const metadata: Metadata = { title: "Edit quotation" };

// Edit a quotation before it is invoiced: same screens as a new order, with the
// shop fixed and only the quotation's brand on offer.
export default async function EditQuotationPage({ params }: { params: Promise<{ id: string }> }) {
  const { user, profile } = await requireRole("salesman", "manager", "super_admin");
  const { id } = await params;
  const supabase = await createClient();
  const { data: o } = await supabase.from("orders").select("id, order_no, status, brand_id, retailer_id, credit_days, notes, created_by, salesman_id, brands(name)").eq("id", id).maybeSingle();
  if (!o) notFound();
  if (o.status !== "quotation" || (profile.role === "salesman" && o.created_by !== user.id && o.salesman_id !== user.id)) redirect(`/m/orders/${id}`);
  const [{ data: lines }, outlets, catalogue, companyName] = await Promise.all([
    supabase.from("order_lines").select("product_id, qty, discount_pct").eq("order_id", id).order("line_no"),
    getOutlets(supabase, user.id).catch(() => null),
    getCatalogue(supabase).catch(() => null),
    getCompanyName(),
  ]);
  const cart: EditQuote["cart"] = {};
  for (const l of lines ?? []) {
    const prev = cart[l.product_id as string];
    cart[l.product_id as string] = { qty: Number(l.qty) + (prev?.qty ?? 0), discount: Number(l.discount_pct ?? 0) };
  }
  const edit: EditQuote = {
    orderId: o.id, orderNo: o.order_no, brandId: o.brand_id, brandName: (o.brands as unknown as { name: string } | null)?.name ?? null,
    retailerId: o.retailer_id, cart, credit: Number(o.credit_days), notes: o.notes ?? "",
  };
  return <OrderFlow key={`edit-${o.id}`} initialOutlets={outlets} initialCatalogue={catalogue} companyName={companyName} edit={edit} />;
}
