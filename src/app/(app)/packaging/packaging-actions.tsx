"use client";

import { useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Ban, Check, CheckCircle2, MessageSquare, Pencil, Plus, RotateCcw, Send, Star, Trash2, Undo2, Upload, XCircle } from "lucide-react";
import { Alert, Button, Input, Label, Select, Textarea } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { uploadMedia } from "@/lib/media-client";
import { todayIST } from "@/lib/gst";
import { CURRENCY_LABEL, PACKAGING_FILE_KIND, PACKAGING_SAMPLE_KIND } from "@/lib/status";
import {
  addPackagingFile, choosePackagingQuote, decidePackagingSample, deletePackagingQuote, movePackagingVersion, newPackagingVersion,
  packagingComment, removePackagingFile, savePackagingQuote, savePackagingSample, setPackagingItemStatus, setPackagingProjectStatus,
} from "@/app/(app)/supply/actions";

function useDone() {
  const router = useRouter();
  const pathname = usePathname();
  return () => { router.replace(pathname); router.refresh(); };
}

const PRIMARY = "bg-primary hover:bg-primary-hover";

// One button that may ask for a note first (reason, what to change…), then runs.
function NoteAction({ label, title, icon: Icon, intro, noteLabel, noteRequired, noteOptional, run, primary, danger, confirm }: {
  label: string; title?: string; icon: typeof Check; intro?: string; noteLabel?: string; noteRequired?: boolean; noteOptional?: boolean;
  run: (note: string) => Promise<{ error?: string }>; primary?: boolean; danger?: boolean; confirm?: string;
}) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const asks = noteRequired || noteOptional || intro;
  function go() {
    start(async () => {
      const res = await run(note.trim());
      if (res.error) { setError(res.error); if (!asks) setOpen(true); }
      else { setOpen(false); setNote(""); done(); }
    });
  }
  return (
    <>
      <Button variant={primary ? undefined : danger && !asks ? "danger" : "secondary"} className={primary ? PRIMARY : undefined} disabled={pending}
        onClick={() => { setError(null); if (asks) setOpen(true); else go(); }}>
        <Icon className="size-4" /> {pending && !asks ? "Saving…" : label}
      </Button>
      {open && (
        <Dialog title={title ?? label} onClose={() => setOpen(false)}>
          {intro && <p className="mb-3 text-sm text-slate-600">{intro}</p>}
          {(noteRequired || noteOptional) && (
            <>
              <Label htmlFor="na-note" hint={noteOptional ? "optional" : undefined}>{noteLabel ?? "Note"}</Label>
              <Textarea id="na-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
            </>
          )}
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button variant={danger ? "danger" : undefined} className={danger ? undefined : PRIMARY} disabled={pending || (noteRequired && !note.trim())} onClick={go}>
              {pending ? "Saving…" : confirm ?? label}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Project and piece status
// ---------------------------------------------------------------------------
export function ProjectStatusButtons({ projectId, status }: { projectId: string; status: string }) {
  if (status !== "active") {
    return <NoteAction label="Reopen" icon={RotateCcw} noteOptional noteLabel="Why" run={(n) => setPackagingProjectStatus(projectId, "active", n)} />;
  }
  return (
    <>
      <NoteAction label="Mark done" icon={CheckCircle2} intro="Done means every piece is designed, sampled and ordered. Nothing can change until it is reopened." noteOptional
        run={(n) => setPackagingProjectStatus(projectId, "done", n)} confirm="Mark done" />
      <NoteAction label="On hold" icon={Undo2} noteOptional noteLabel="Why" run={(n) => setPackagingProjectStatus(projectId, "on_hold", n)} />
      <NoteAction label="Cancel" title="Cancel project" icon={Ban} noteRequired noteLabel="Reason" danger confirm="Cancel project"
        run={(n) => setPackagingProjectStatus(projectId, "cancelled", n)} />
    </>
  );
}

export function ItemStatusButton({ itemId, status }: { itemId: string; status: string }) {
  return status === "dropped"
    ? <NoteAction label="Bring back" icon={RotateCcw} noteOptional run={(n) => setPackagingItemStatus(itemId, "active", n)} />
    : <NoteAction label="Drop piece" title="Drop this piece" icon={Ban} intro="The piece stays in the history; its designs and quotes are kept." noteRequired noteLabel="Reason" danger confirm="Drop piece"
        run={(n) => setPackagingItemStatus(itemId, "dropped", n)} />;
}

// ---------------------------------------------------------------------------
// Design versions
// ---------------------------------------------------------------------------
export function NewVersionButton({ itemId, nextNo, primary }: { itemId: string; nextNo: number; primary?: boolean }) {
  return (
    <NoteAction label={`Start v${nextNo}`} title={`Design version ${nextNo}`} icon={Plus} primary={primary}
      intro="Upload the files of this version, then send it for approval."
      noteOptional={nextNo === 1} noteRequired={nextNo > 1} noteLabel={nextNo > 1 ? "What changes in this version" : "Note"}
      run={(n) => newPackagingVersion(itemId, n)} confirm="Start version" />
  );
}

export function VersionButtons({ versionId, status, canDecide, canWithdraw, hasFiles }: {
  versionId: string; status: string; canDecide: boolean; canWithdraw: boolean; hasFiles: boolean;
}) {
  if (status === "draft") {
    return (
      <>
        <NoteAction label="Send for approval" icon={Send} primary={hasFiles} noteOptional noteLabel="Note for the reviewer"
          run={(n) => movePackagingVersion(versionId, "submit", n)} />
        <NoteAction label="Discard" title="Discard this draft" icon={Trash2} intro="The draft and its files stay in the history but can no longer be sent." danger confirm="Discard draft"
          run={() => movePackagingVersion(versionId, "discard")} />
      </>
    );
  }
  if (status === "in_review") {
    return (
      <>
        {canDecide && <NoteAction label="Approve" title="Approve this design" icon={Check} primary noteOptional
          intro="The approved design is the one printed: purchase orders for this piece carry it. A design approved before is replaced."
          run={(n) => movePackagingVersion(versionId, "approve", n)} />}
        {canDecide && <NoteAction label="Ask for changes" icon={XCircle} noteRequired noteLabel="What has to change"
          run={(n) => movePackagingVersion(versionId, "changes", n)} />}
        {canWithdraw && <NoteAction label="Take back" icon={Undo2} intro="It goes back to draft, so files can be changed." confirm="Take back"
          run={() => movePackagingVersion(versionId, "withdraw")} />}
      </>
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Files (to a draft version, or photos of a sample being checked)
// ---------------------------------------------------------------------------
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.ai,.eps,.psd,.cdr,.svg,.zip";

export function UploadFilesButton({ itemId, versionId, sampleId, defaultKind = "artwork", label = "Upload files" }: {
  itemId: string; versionId?: string; sampleId?: string; defaultKind?: string; label?: string;
}) {
  const done = useDone();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState(defaultKind);
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function upload() {
    setError(null);
    start(async () => {
      let n = 0;
      for (const f of files) {
        n += 1;
        setProgress(`Uploading ${n} of ${files.length}: ${f.name}`);
        try {
          const path = await uploadMedia("packaging-file", f, { target: itemId });
          const res = await addPackagingFile({ itemId, versionId: versionId ?? null, sampleId: sampleId ?? null, kind, path, name: f.name, type: f.type, size: f.size });
          if (res.error) throw new Error(res.error);
        } catch (e) {
          setProgress(null);
          setError(`${f.name}: ${(e as Error).message}${n > 1 ? ` (the first ${n - 1} were saved)` : ""}`);
          if (n > 1) done();
          return;
        }
      }
      setProgress(null);
      setFiles([]);
      setOpen(false);
      done();
    });
  }
  return (
    <>
      <Button variant="secondary" onClick={() => { setError(null); setFiles([]); setKind(defaultKind); setOpen(true); }}><Upload className="size-4" /> {label}</Button>
      {open && (
        <Dialog title={label} onClose={() => !pending && setOpen(false)}>
          <div className="space-y-3">
            <div>
              <Label htmlFor="up-kind">These files are</Label>
              <Select id="up-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
                {Object.entries(PACKAGING_FILE_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </div>
            <div>
              <Label htmlFor="up-files" hint="PDF, JPG, PNG, WebP, AI, EPS, PSD, CDR, SVG or ZIP">Files</Label>
              <input ref={input} id="up-files" type="file" multiple accept={ACCEPT} className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium"
                onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
              {files.length > 0 && <p className="mt-1 text-xs text-slate-500">{files.length} file{files.length === 1 ? "" : "s"}, {(files.reduce((t, f) => t + f.size, 0) / 1048576).toFixed(1)} MB</p>}
            </div>
            {progress && <p className="text-sm text-slate-600">{progress}</p>}
          </div>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" disabled={pending} onClick={() => setOpen(false)}>Close</Button>
            <Button className={PRIMARY} disabled={pending || files.length === 0} onClick={upload}>{pending ? "Uploading…" : "Upload"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

// Remove with a confirmation, as removing a shipment cost does.
function ConfirmRemove({ label, title, text, run }: { label: string; title: string; text: string; run: () => Promise<{ error?: string }> }) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button type="button" onClick={() => { setError(null); setOpen(true); }} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600" aria-label={label} title="Remove"><Trash2 className="size-4" /></button>
      {open && (
        <Dialog title={title} onClose={() => setOpen(false)}>
          <p className="text-sm text-slate-600">{text}</p>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Keep</Button>
            <Button variant="danger" disabled={pending} onClick={() => start(async () => {
              const res = await run();
              if (res.error) setError(res.error); else { setOpen(false); done(); }
            })}>{pending ? "Removing…" : "Remove"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function RemoveFileButton({ fileId, name }: { fileId: string; name: string }) {
  return <ConfirmRemove label={`Remove ${name}`} title="Remove this file?" text={`${name} is deleted from the draft and from storage.`} run={() => removePackagingFile(fileId)} />;
}

// ---------------------------------------------------------------------------
// Printer quotes
// ---------------------------------------------------------------------------
export type QuoteRow = {
  id: string; supplier_id: string; quote_date: string; currency: string; qty: number; unit_price: number;
  moq: number | null; lead_days: number | null; valid_until: string | null; notes: string | null;
};
type Currency = "INR" | "CNY" | "USD";

export function QuoteButton({ itemId, suppliers, quote }: { itemId: string; suppliers: { id: string; name: string; currency: string | null }[]; quote?: QuoteRow }) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState(quote?.supplier_id ?? "");
  const [quoteDate, setQuoteDate] = useState(quote?.quote_date ?? todayIST());
  const [currency, setCurrency] = useState<Currency>((quote?.currency as Currency) ?? "INR");
  const [qty, setQty] = useState(quote ? String(quote.qty) : "");
  const [price, setPrice] = useState(quote ? String(quote.unit_price) : "");
  const [moq, setMoq] = useState(quote?.moq != null ? String(quote.moq) : "");
  const [lead, setLead] = useState(quote?.lead_days != null ? String(quote.lead_days) : "");
  const [validUntil, setValidUntil] = useState(quote?.valid_until ?? "");
  const [notes, setNotes] = useState(quote?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function openDialog() {
    if (!quote) {
      setSupplierId(""); setQuoteDate(todayIST()); setCurrency("INR"); setQty(""); setPrice(""); setMoq(""); setLead(""); setValidUntil(""); setNotes("");
    }
    setError(null);
    setOpen(true);
  }
  function chooseSupplier(id: string) {
    setSupplierId(id);
    const c = suppliers.find((s) => s.id === id)?.currency;
    if (!quote && (c === "INR" || c === "CNY" || c === "USD")) setCurrency(c);
  }
  function save() {
    setError(null);
    if (!supplierId) return setError("Choose the printer.");
    if (!(Number(qty) > 0)) return setError("Enter the quantity quoted.");
    if (price === "" || !(Number(price) >= 0)) return setError("Enter the price per piece.");
    start(async () => {
      const res = await savePackagingQuote({
        quoteId: quote?.id ?? null, itemId, supplierId, quoteDate, currency, qty: Number(qty), unitPrice: Number(price),
        moq: moq ? Number(moq) : null, leadDays: lead ? Number(lead) : null, validUntil: validUntil || null, notes,
      });
      if (res.error) return setError(res.error);
      setOpen(false);
      done();
    });
  }
  return (
    <>
      {quote
        ? <button type="button" aria-label="Edit quote" title="Edit" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" onClick={openDialog}><Pencil className="size-4" /></button>
        : <Button variant="secondary" onClick={openDialog}><Plus className="size-4" /> Add quote</Button>}
      {open && (
        <Dialog title={quote ? "Edit quote" : "Printer quote"} onClose={() => setOpen(false)}>
          <div className="space-y-3">
            <div>
              <Label htmlFor="q-sup">Printer / supplier</Label>
              <Select id="q-sup" value={supplierId} onChange={(e) => chooseSupplier(e.target.value)}>
                <option value="">Choose…</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label htmlFor="q-date">Quote date</Label><Input id="q-date" type="date" max={todayIST()} value={quoteDate} onChange={(e) => setQuoteDate(e.target.value)} /></div>
              <div>
                <Label htmlFor="q-cur">Currency</Label>
                <Select id="q-cur" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                  {(["INR", "CNY", "USD"] as const).map((c) => <option key={c} value={c}>{CURRENCY_LABEL[c]}</option>)}
                </Select>
              </div>
              <div><Label htmlFor="q-qty">Quantity</Label><Input id="q-qty" type="number" min="1" step="1" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
              <div><Label htmlFor="q-price" hint="without GST">Price per piece</Label><Input id="q-price" type="number" min="0" step="0.0001" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
              <div><Label htmlFor="q-moq" hint="optional">Minimum order</Label><Input id="q-moq" type="number" min="1" step="1" inputMode="numeric" value={moq} onChange={(e) => setMoq(e.target.value)} /></div>
              <div><Label htmlFor="q-lead" hint="days, optional">Lead time</Label><Input id="q-lead" type="number" min="0" max="365" step="1" inputMode="numeric" value={lead} onChange={(e) => setLead(e.target.value)} /></div>
              <div><Label htmlFor="q-valid" hint="optional">Valid until</Label><Input id="q-valid" type="date" min={quoteDate} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></div>
            </div>
            <div><Label htmlFor="q-notes" hint="optional">Notes</Label><Textarea id="q-notes" rows={2} placeholder="e.g. includes spot UV, plates charged extra" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          </div>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button className={PRIMARY} disabled={pending} onClick={save}>{pending ? "Saving…" : "Save quote"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function ChooseQuoteButton({ quoteId, chosen }: { quoteId: string; chosen: boolean }) {
  const done = useDone();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Button size="sm" variant={chosen ? undefined : "secondary"} className={chosen ? PRIMARY : undefined} disabled={pending}
        onClick={() => start(async () => { const r = await choosePackagingQuote(quoteId, !chosen); if (r.error) setError(r.error); else done(); })}>
        <Star className="size-4" /> {chosen ? "Chosen" : "Choose"}
      </Button>
      {error && <span className="block text-xs text-red-600">{error}</span>}
    </>
  );
}

export function DeleteQuoteButton({ quoteId }: { quoteId: string }) {
  return <ConfirmRemove label="Remove quote" title="Remove this quote?" text="The quote is taken off this piece; the history keeps a note of it." run={() => deletePackagingQuote(quoteId)} />;
}

// ---------------------------------------------------------------------------
// Proofs and samples
// ---------------------------------------------------------------------------
export function SampleButton({ itemId, versions, suppliers, defaultVersionId }: {
  itemId: string; versions: { id: string; label: string }[]; suppliers: { id: string; name: string }[]; defaultVersionId: string;
}) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [versionId, setVersionId] = useState(defaultVersionId);
  const [kind, setKind] = useState("physical_sample");
  const [supplierId, setSupplierId] = useState("");
  const [receivedOn, setReceivedOn] = useState(todayIST());
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function save() {
    setError(null);
    start(async () => {
      const res = await savePackagingSample({ sampleId: null, itemId, versionId, kind, supplierId: supplierId || null, receivedOn: receivedOn || null, notes });
      if (res.error) return setError(res.error);
      setOpen(false);
      done();
    });
  }
  return (
    <>
      <Button variant="secondary" onClick={() => { setVersionId(defaultVersionId); setKind("physical_sample"); setSupplierId(""); setReceivedOn(todayIST()); setNotes(""); setError(null); setOpen(true); }}>
        <Plus className="size-4" /> Add proof or sample
      </Button>
      {open && (
        <Dialog title="Proof or sample" onClose={() => setOpen(false)}>
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="s-kind">What came</Label>
                <Select id="s-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
                  {Object.entries(PACKAGING_SAMPLE_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </div>
              <div>
                <Label htmlFor="s-ver">Of design</Label>
                <Select id="s-ver" value={versionId} onChange={(e) => setVersionId(e.target.value)}>
                  {versions.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                </Select>
              </div>
              <div>
                <Label htmlFor="s-sup" hint="optional">From</Label>
                <Select id="s-sup" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                  <option value="">—</option>
                  {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
              </div>
              <div><Label htmlFor="s-on">Received on</Label><Input id="s-on" type="date" max={todayIST()} value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} /></div>
            </div>
            <div><Label htmlFor="s-notes" hint="optional">Notes</Label><Textarea id="s-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
            <p className="text-xs text-slate-500">Add photos after saving, then approve or reject it.</p>
          </div>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button className={PRIMARY} disabled={pending || !versionId} onClick={save}>{pending ? "Saving…" : "Save"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function DecideSampleButtons({ sampleId, status, isAdmin }: { sampleId: string; status: string; isAdmin: boolean }) {
  if (status !== "pending") {
    return isAdmin ? <NoteAction label="Reopen" icon={RotateCcw} intro="The sample goes back to being checked." confirm="Reopen" run={() => decidePackagingSample(sampleId, "pending")} /> : null;
  }
  return (
    <>
      <NoteAction label="Approve" title="Approve sample" icon={Check} primary noteOptional run={(n) => decidePackagingSample(sampleId, "approved", n)} />
      <NoteAction label="Reject" title="Reject sample" icon={XCircle} noteRequired noteLabel="What is wrong" danger confirm="Reject sample"
        run={(n) => decidePackagingSample(sampleId, "rejected", n)} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------
export function CommentBox({ projectId, itemId, versionId }: { projectId: string | null; itemId: string | null; versionId?: string | null }) {
  const done = useDone();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="mt-3">
      <Label htmlFor="c-note">Comment</Label>
      <Textarea id="c-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Printer feedback, decisions, reminders…" />
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
      <div className="mt-2 flex justify-end">
        <Button size="sm" variant="secondary" disabled={pending || !note.trim()} onClick={() => start(async () => {
          const r = await packagingComment(projectId, itemId, versionId ?? null, note.trim());
          if (r.error) setError(r.error); else { setNote(""); setError(null); done(); }
        })}><MessageSquare className="size-4" /> {pending ? "Saving…" : "Add comment"}</Button>
      </div>
    </div>
  );
}
