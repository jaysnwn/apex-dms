"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, LocateFixed, RotateCcw } from "lucide-react";
import { Alert, Button, Textarea } from "@/components/ui";
import { officeCheckIn, officeCheckOut, type OfficeState } from "@/lib/office-actions";

type Pos = { lat: number; lng: number; accuracy: number };

// Office check-in / check-out (0073): a live selfie from the front camera (no
// gallery) and the phone's GPS, sent together. "field" asks to start the day
// away from the office (an admin approves).
export function OfficeCheck({ action, onDone, onCancel }: {
  action: "in" | "out" | "field";
  onDone: (s: OfficeState) => void;
  onCancel?: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [needReason, setNeedReason] = useState(action === "field");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  // camera
  useEffect(() => {
    let stopped = false;
    if (photo) return;
    (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 720 } }, audio: false });
        if (stopped) { s.getTracks().forEach((t) => t.stop()); return; }
        stream.current = s;
        if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => undefined); }
      } catch {
        setProblem("Allow the camera for this app: tap the lock icon next to the address (or Settings → Apps → Chrome → Permissions → Camera), then try again.");
      }
    })();
    return () => { stopped = true; stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; };
  }, [photo]);

  // location, refreshed until it is accurate enough
  useEffect(() => {
    if (!("geolocation" in navigator)) { setProblem("This phone cannot share its location."); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => setPos((old) => (!old || p.coords.accuracy <= old.accuracy ? { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy } : old)),
      () => setProblem("Turn on location (GPS) and allow it for this app, then try again."),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  function snap() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const w = 480, h = Math.round((v.videoHeight / v.videoWidth) * w);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d");
    if (!g) return;
    g.translate(w, 0); g.scale(-1, 1);   // as the person saw it
    g.drawImage(v, 0, 0, w, h);
    c.toBlob((b) => { if (b) setPhoto({ blob: b, url: URL.createObjectURL(b) }); }, "image/jpeg", 0.82);
  }

  async function send() {
    if (!photo || !pos) return;
    setBusy(true);
    setProblem(null);
    const f = new FormData();
    f.append("selfie", photo.blob, "selfie.jpg");
    f.append("lat", String(pos.lat));
    f.append("lng", String(pos.lng));
    f.append("accuracy", String(Math.round(pos.accuracy)));
    f.append("reason", reason.trim());
    if (action === "field") f.append("mode", "field");
    const r = action === "out" ? await officeCheckOut(f) : await officeCheckIn(f);
    setBusy(false);
    if (r.error) {
      setProblem(r.error);
      if (action === "out" && r.error.includes("outside the office")) setNeedReason(true);
      return;
    }
    if (r.state) onDone(r.state);
  }

  const verb = action === "out" ? "Check out" : action === "field" ? "Send request" : "Check in";
  return (
    <div className="space-y-3">
      <div className="relative mx-auto aspect-[3/4] w-full max-w-xs overflow-hidden rounded-2xl bg-slate-900">
        {photo
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={photo.url} alt="Your selfie" className="size-full object-cover" />
          : <video ref={video} playsInline muted className="size-full -scale-x-100 object-cover" />}
      </div>
      <div className="flex justify-center gap-2">
        {photo
          ? <Button variant="secondary" onClick={() => setPhoto(null)} disabled={busy}><RotateCcw className="size-4" aria-hidden /> Retake</Button>
          : <Button onClick={snap}><Camera className="size-4" aria-hidden /> Take selfie</Button>}
      </div>
      <p className="flex items-center justify-center gap-1.5 text-xs text-text-2">
        <LocateFixed className="size-3.5" aria-hidden />
        {pos ? `Location found (±${Math.round(pos.accuracy)} m)` : "Finding your location…"}
      </p>
      {needReason && (
        <div>
          <label htmlFor="office-reason" className="mb-1.5 block text-[13px] font-medium text-text">
            {action === "field" ? "Why are you starting from the field?" : "You are outside the office: why are you checking out here?"}
          </label>
          <Textarea id="office-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300}
            placeholder={action === "field" ? "e.g. Route starts in Akole today" : "e.g. Last shop in Rajur, going home"} />
        </div>
      )}
      {problem && <Alert>{problem}</Alert>}
      <div className="flex gap-2">
        {onCancel && <Button variant="secondary" className="flex-1" onClick={onCancel} disabled={busy}>Cancel</Button>}
        <Button className="flex-1" onClick={send} disabled={busy || !photo || !pos || (needReason && reason.trim().length < 3)}>
          {busy ? "Saving…" : verb}
        </Button>
      </div>
    </div>
  );
}
