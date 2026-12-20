"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { setViewOnly } from "@/lib/office-actions";

// A Manager who can see everything and change nothing (0073).
export function ViewOnlySwitch({ userId, name, initial }: { userId: string; name: string; initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [pending, start] = useTransition();
  return (
    <div className="mb-4 rounded-lg bg-sunken px-3 py-2.5">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" className="size-4 accent-primary" checked={on} disabled={pending}
          onChange={(e) => {
            const next = e.target.checked;
            setOn(next);
            start(async () => {
              const r = await setViewOnly(userId, next);
              if (r.error) { setOn(!next); toast.error(r.error); }
              else toast.success(next ? `${name} can now only view` : `${name} can make changes again`);
            });
          }} />
        View only
      </label>
      <p className="mt-1 pl-6 text-xs text-text-2">Sees everything, changes nothing. He can still check in at the office, apply for his own leave and log his own expenses.</p>
    </div>
  );
}
