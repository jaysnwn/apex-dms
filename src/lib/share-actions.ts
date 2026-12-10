"use server";

import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { requireRole } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { renderPdf, type PdfKind } from "@/pdf/render";

const LINK_DAYS = 30;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"; // no look-alikes (0/O, 1/l/I)

function shortCode(len = 8) {
  const bytes = randomBytes(len);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

// The public address of this app, for links sent to retailers.
// Set NEXT_PUBLIC_APP_URL (e.g. https://dms.yourdomain.in) once the app is online.
async function appOrigin() {
  const env = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "");
  if (env) return env;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return host ? `${proto}://${host}` : "";
}

const isLocal = (origin: string) => /^https?:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(origin) || !origin;

// Renders the PDF (with the caller's permissions), stores it privately and
// returns a WhatsApp link with a short download link for the retailer:
//   https://<app>/d/k3Xa9QpL   (valid 30 days, re-signed on every open)
// message: the staff's own note (GST filing → Send to shops); without it the
// document's standard line is used.
export async function shareOnWhatsApp(kind: PdfKind, id: string, query = "", message?: string): Promise<{ url?: string; error?: string; localLink?: boolean }> {
  const { user, tenant } = await requireRole();
  // Rendered with the caller's own permissions, inside their business.
  const pdf = await renderPdf(kind, id, new URLSearchParams(query));
  if (!pdf) return { error: "Document not found." };

  let link = "";
  let localLink = false;
  // which step failed, so the error log says why (not just "check the key")
  let step = "server key";
  try {
    const admin = createAdminClient();
    step = "saving the PDF";
    // The service key bypasses every database rule, so the business is named
    // explicitly here: its own storage folder, and the link row carries it.
    const path = `${tenant.id}/${kind}/${id}/${pdf.filename}`;
    const { error: upErr } = await admin.storage.from("documents").upload(path, pdf.buffer, { contentType: "application/pdf", upsert: true });
    if (upErr) throw upErr;
    step = "making the short link";

    const origin = await appOrigin();
    if (isLocal(origin)) {
      // Running on this computer: a short link to it would not open on the shop's phone,
      // so use the (long) storage link until the app is online.
      const { data, error } = await admin.storage.from("documents").createSignedUrl(path, LINK_DAYS * 24 * 3600, { download: pdf.filename });
      if (error) throw error;
      link = data.signedUrl;
      localLink = true;
    } else {
      // Reuse an existing, still-valid short link for the same document.
      const { data: existing } = await admin.from("share_links").select("code").eq("tenant_id", tenant.id).eq("path", path).gt("expires_at", new Date(Date.now() + 864e5).toISOString()).limit(1).maybeSingle();
      let code = existing?.code as string | undefined;
      let lastInsertError: string | undefined;
      if (!code) {
        for (let i = 0; i < 3 && !code; i++) {
          const c = shortCode();
          const { error } = await admin.from("share_links").insert({ tenant_id: tenant.id, code: c, path, filename: pdf.filename, expires_at: new Date(Date.now() + LINK_DAYS * 864e5).toISOString(), created_by: user.id });
          if (!error) code = c;
          else lastInsertError = error.message;
        }
      }
      if (!code) throw new Error(lastInsertError ?? "no code");
      link = `${origin}/d/${code}`;
    }
  } catch (e) {
    const reason = (e as { message?: string })?.message ?? String(e);
    // One line for the hosting's logs and one row in the error log (System health).
    console.error(JSON.stringify({ level: "error", at: new Date().toISOString(), what: "WhatsApp PDF link", step, kind, message: reason.slice(0, 300) }));
    try {
      const sb = await createClient();
      await sb.rpc("report_app_error", { p_source: "server", p_message: `WhatsApp PDF link failed at ${step}: ${reason}`.slice(0, 500), p_digest: null, p_path: `/share/${kind}`, p_detail: null });
    } catch { /* reporting must never make it worse */ }
    return { error: `Could not prepare the PDF link (${step}). The reason is in System health → Errors.` };
  }

  const phone = pdf.phone ? `91${pdf.phone.replace(/\D/g, "").slice(-10)}` : "";
  const note = message?.trim().slice(0, 1500);
  const text = `${note || pdf.shareText}\n\nPDF: ${link}`;
  return { url: `https://wa.me/${phone}?text=${encodeURIComponent(text)}`, localLink };
}
