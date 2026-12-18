import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { TransferForm, type TransferBatch } from "../../costing-actions";

export const metadata: Metadata = { title: "Send stock" };

export default async function NewTransferPage() {
  await requireRole("super_admin", "manager", "warehouse");
  const supabase = await createClient();
  const [{ data: warehouses }, { data: stock }] = await Promise.all([
    supabase.from("warehouses").select("id, name, purpose").eq("is_active", true).order("name"),
    supabase.from("batch_stock").select("batch_id, batch_no, warehouse_id, product_name, sku, qty, unit_cost, received_on").gt("qty", 0).order("received_on"),
  ]);
  const whs = (warehouses ?? []).filter((w) => w.purpose === null || w.purpose === "production");
  const batches: TransferBatch[] = (stock ?? []).map((b) => ({
    batchId: b.batch_id as string, batchNo: b.batch_no as string, warehouseId: b.warehouse_id as string,
    productName: b.product_name as string, sku: b.sku as string, qty: Number(b.qty), unitCost: Number(b.unit_cost),
  }));
  const from = whs.find((w) => w.purpose === "production") ?? whs[0];
  const to = whs.find((w) => w.purpose === null && w.id !== from?.id);
  return <TransferForm warehouses={whs} batches={batches} defaults={{ fromId: from?.id ?? "", toId: to?.id ?? "" }} />;
}
