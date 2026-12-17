"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { isConnectionLost, isOldVersion, wasReopened } from "@/lib/app-errors";
import { reportError } from "@/lib/report-error";

// Errors that happen outside a page's own error screen (in a click handler, a
// background sync, a failed promise) are sent to the error log too. A lost
// connection and an app version that is gone are told to the person instead of
// failing without a word.
export function ErrorListener() {
  useEffect(() => {
    if (wasReopened()) toast.info("The app was updated, so this page was opened again. Enter anything you had not saved yet.", { duration: 10_000 });
    const seen = (error: unknown) => {
      if (isConnectionLost(error)) toast.error("No connection. Check the network and try again.", { id: "connection" });
      else if (isOldVersion(error)) toast.info("The app was updated. Reload to go on.", { id: "updated", duration: Infinity, action: { label: "Reload", onClick: () => location.reload() } });
      reportError(error);
    };
    const onError = (e: ErrorEvent) => seen(e.error ?? e.message);
    const onRejection = (e: PromiseRejectionEvent) => seen(e.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
