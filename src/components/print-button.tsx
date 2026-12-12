"use client";

import { useRef, useState } from "react";
import { Printer } from "lucide-react";
import { cn } from "./ui";

// Prints a PDF straight away: on a computer the print window opens over the page
// (the PDF loads in a hidden frame); on a phone the PDF opens, ready to print or share.
export function PrintButton({ href, label = "Print", primary = false, size = "md" }: { href: string; label?: string; primary?: boolean; size?: "sm" | "md" }) {
  const [busy, setBusy] = useState(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  async function print() {
    if (busy) return;
    const phone = window.matchMedia("(pointer: coarse)").matches;
    if (phone) {
      window.open(href, "_blank", "noopener");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(href, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(new Blob([await res.blob()], { type: "application/pdf" }));
      frameRef.current?.remove();
      const frame = document.createElement("iframe");
      frame.title = "Print";
      frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
      frame.onload = () => {
        // the PDF viewer needs a moment after load before it can print
        setTimeout(() => {
          try {
            frame.contentWindow?.focus();
            frame.contentWindow?.print();
          } catch {
            window.open(url, "_blank", "noopener");
          }
          setBusy(false);
        }, 250);
      };
      frame.src = url;
      document.body.appendChild(frame);
      frameRef.current = frame;
      // tidy up long after the print window has closed
      setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 5 * 60_000);
    } catch {
      window.open(href, "_blank", "noopener");
      setBusy(false);
    }
  }

  return (
    <button type="button" onClick={print} aria-busy={busy}
      className={cn(
        "inline-flex items-center gap-2 rounded-lg font-medium transition-[transform,background-color] active:scale-[0.97]",
        size === "sm" ? "h-8 px-3 text-sm" : "h-10 px-4 text-sm",
        primary ? "bg-primary text-on-fill hover:bg-primary-hover" : "border border-slate-300 bg-surface hover:bg-slate-50",
      )}>
      <Printer className="size-4" aria-hidden /> {busy ? "Preparing…" : label}
    </button>
  );
}
