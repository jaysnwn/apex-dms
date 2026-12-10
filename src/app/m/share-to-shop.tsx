"use client";

import { useState } from "react";
import { Download, MessageCircle } from "lucide-react";
import { shareOnWhatsApp } from "@/lib/share-actions";
import type { PdfKind } from "@/pdf/kinds";
import { cn } from "@/components/ui";

// Sends a document (statement, invoice) straight to the shop's own WhatsApp chat:
// the chat with the shop's number opens with the PDF link and a short message,
// and the salesman only taps Send. "Download" saves the PDF on the phone.
// Without a saved number, WhatsApp asks whom to send it to.
export function ShareToShop({ kind, id, query = "", shop, mobile, label, fallbackText, compact = false }: {
  kind: PdfKind; id: string; query?: string; shop: string; mobile: string | null; label: string; fallbackText?: string; compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const pdfUrl = `/api/pdf/${kind}/${id}${query ? `?${query}` : ""}`;
  const downloadUrl = `${pdfUrl}${query ? "&" : "?"}download=1`;

  async function send() {
    setNote(null);
    setBusy(true);
    // Open the window inside the tap so phones don't block it, then point it at WhatsApp.
    const win = window.open("about:blank", "_blank");
    const res = await shareOnWhatsApp(kind, id, query).catch(() => ({ url: undefined, error: "Network problem", localLink: false }));
    let url = res.url;
    if (!url) {
      const text = fallbackText ?? `${label} for ${shop}`;
      url = mobile ? `https://wa.me/91${mobile}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
      setNote(res.error ? `The PDF link could not be made (${res.error}). A short message was opened instead.` : null);
    }
    if (win) win.location.href = url;
    else window.location.href = url;
    setBusy(false);
  }

  return (
    <div className="space-y-2">
      <div className={cn("grid gap-2", compact ? "grid-cols-2" : "grid-cols-1")}>
        <button onClick={send} disabled={busy} className={cn("flex items-center justify-center gap-2 rounded-2xl bg-[#25D366] font-bold text-on-fill shadow-md active:scale-[0.99] disabled:opacity-70", compact ? "h-12 text-sm" : "h-14 text-lg")}>
          <MessageCircle className="size-5" /> {busy ? "Preparing…" : compact ? "WhatsApp" : `Send to ${mobile ? shop : "WhatsApp"}`}
        </button>
        <a href={downloadUrl} className={cn("flex items-center justify-center gap-2 rounded-2xl bg-surface font-semibold text-slate-800 ring-1 ring-slate-300 active:bg-slate-50", compact ? "h-12 text-sm" : "h-12")}>
          <Download className="size-5" /> Download PDF
        </a>
      </div>
      {!compact && (
        <p className="text-center text-xs text-slate-500">
          {mobile ? <>Opens WhatsApp with <b>{shop}</b> ({mobile}) and the PDF link. Tap Send.</> : "No mobile number saved for this shop: WhatsApp will ask whom to send it to."}
        </p>
      )}
      {note && <p className="text-center text-xs text-amber-700">{note}</p>}
    </div>
  );
}
