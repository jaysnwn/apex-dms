"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import * as m from "motion/react-m";
import { ease } from "@/lib/motion";

// Page change: a quick fade with an 8px rise when you move to another section.
// Switching tabs inside a section (same first path segment) swaps instantly.
//
// Set only in an effect, so only in the browser. This file also runs on the server,
// where a module variable is shared by everybody's requests: the server then drew
// the animated page while the browser expected the plain one, and React threw the
// page away and drew it again ("parentNode" errors in the error log).
let lastSection: string | null = null;

export default function Template({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const section = pathname.split("/")[1] ?? "";
  // Decided once, when the page opens: changing it later would rebuild the page.
  const [animate] = useState(() => lastSection !== null && lastSection !== section);
  useEffect(() => {
    lastSection = section;
  }, [section]);
  if (!animate) return <>{children}</>;
  return (
    <m.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: ease.out }}>
      {children}
    </m.div>
  );
}

