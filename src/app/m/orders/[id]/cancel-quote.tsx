"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { askConfirm } from "@/components/confirm";
import { toast } from "sonner";
import { cancelMyQuotation } from "../../actions";

export function CancelQuote({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function go() {
    if (!(await askConfirm("Cancel this quotation? The shop will not be billed for it.", { confirmLabel: "Cancel quotation", danger: true }))) return;
    setBusy(true);
    const r = await cancelMyQuotation(orderId, "Cancelled by salesman").catch(() => ({ error: "Network problem" }));
    setBusy(false);
    if ("error" in r && r.error) toast.error(r.error);
    else router.refresh();
  }
  return (
    <button onClick={go} disabled={busy} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-surface font-semibold text-red-600 ring-1 ring-red-200 active:bg-red-50 disabled:opacity-60">
      <X className="size-4" /> {busy ? "Cancelling…" : "Cancel"}
    </button>
  );
}
