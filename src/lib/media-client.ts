"use client";

import { prepareUpload, type UploadKind } from "@/lib/media-actions";

// Uploads one file to Cloudinary and returns the path to save with the record
// (the same `<business>/…` path the app always stored). Throws a readable
// message on failure.
export async function uploadMedia(
  kind: UploadKind,
  file: Blob & { name?: string },
  opts: { target?: string; prefix?: "proof-" } = {},
): Promise<string> {
  const res = await prepareUpload({ kind, type: file.type, name: file.name, target: opts.target, prefix: opts.prefix });
  if (!res.ticket) throw new Error(res.error ?? "Upload could not start.");
  const form = new FormData();
  for (const [k, v] of Object.entries(res.ticket.fields)) form.append(k, v);
  form.append("file", file);
  let r: Response;
  try {
    r = await fetch(res.ticket.url, { method: "POST", body: form });
  } catch {
    throw new Error("Upload failed: check the internet connection and try again.");
  }
  if (!r.ok) {
    let msg = `Upload failed (${r.status})`;
    try { msg = ((await r.json()) as { error?: { message?: string } }).error?.message || msg; } catch { /* keep msg */ }
    throw new Error(msg);
  }
  return res.ticket.path;
}
