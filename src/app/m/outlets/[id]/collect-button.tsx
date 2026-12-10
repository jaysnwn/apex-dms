"use client";

import { useState } from "react";
import { IndianRupee } from "lucide-react";
import { CollectSheet } from "../../collect-sheet";

export function CollectButton({ retailerId, shop, outstanding, overdue }: { retailerId: string; shop: string; outstanding: number; overdue: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} className="flex h-14 items-center justify-center gap-2 rounded-2xl bg-emerald-600 font-bold text-white shadow-md active:scale-[0.98]">
        <IndianRupee className="size-5" /> Collect
      </button>
      {open && <CollectSheet retailerId={retailerId} shop={shop} outstanding={outstanding} overdue={overdue} onClose={() => setOpen(false)} />}
    </>
  );
}
