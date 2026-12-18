"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { changeTvPassword, createTvLogin, removeTvLogin, setTvOn } from "./tv-actions";
import type { ActionState } from "./actions";
import type { TvLogin } from "./tv-login";
import { askConfirm } from "@/components/confirm";
import { Alert, Badge, Button, Input, Label } from "@/components/ui";
import { PASSWORD_RULE } from "@/lib/password-policy";

// Users -> Office TV: the TV's own login. The TV signs in on the normal sign-in
// page with it and shows the live sales screen; it can see nothing else.
export function TvLoginCard({ tv }: { tv: TvLogin }) {
  return tv ? <TvLoginShown tv={tv} /> : <TvLoginNew />;
}

function TvLoginNew() {
  const [state, action, pending] = useActionState<ActionState, FormData>(createTvLogin, {});
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      <div>
        <Label htmlFor="tv-email" hint="one just for the TV">Email (login)</Label>
        <Input id="tv-email" name="email" type="email" required autoComplete="off" placeholder="tv@yourcompany.com" />
      </div>
      <div>
        <Label htmlFor="tv-password" hint={PASSWORD_RULE}>Password</Label>
        <Input id="tv-password" name="password" type="text" minLength={10} required autoComplete="new-password" />
      </div>
      <div className="flex flex-col gap-3 sm:col-span-2 sm:flex-row sm:items-center">
        <Button type="submit" disabled={pending}>{pending ? "Making…" : "Make TV login"}</Button>
        {state.error && <Alert>{state.error}</Alert>}
        {state.ok && <Alert tone="green">{state.ok}</Alert>}
      </div>
    </form>
  );
}

function TvLoginShown({ tv }: { tv: NonNullable<TvLogin> }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(changeTvPassword, {});
  const [msg, setMsg] = useState<ActionState>({});
  const [busy, start] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state]);

  const run = (fn: () => Promise<ActionState>) => start(async () => setMsg(await fn()));
  const toggle = async () => {
    if (tv.on && !(await askConfirm("Switch off the TV login? The TV is signed out within the hour and cannot sign in until you switch it on.", { confirmLabel: "Switch off", danger: true }))) return;
    run(() => setTvOn(!tv.on));
  };
  const remove = async () => {
    if (!(await askConfirm(`Remove the TV login ${tv.email}? The TV is signed out within the hour. You can then make a new TV login.`, { confirmLabel: "Remove", danger: true }))) return;
    run(() => removeTvLogin());
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-slate-900">{tv.email}</span>
        {tv.on ? <Badge tone="green">On</Badge> : <Badge tone="red">Switched off</Badge>}
      </div>
      <form ref={formRef} action={action} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="sm:w-80">
          <Label htmlFor="tv-new-password" hint={PASSWORD_RULE}>New password</Label>
          <Input id="tv-new-password" name="password" type="text" minLength={10} required autoComplete="new-password" />
        </div>
        <Button type="submit" variant="secondary" disabled={pending}>{pending ? "Changing…" : "Change password"}</Button>
      </form>
      {state.error && <Alert>{state.error}</Alert>}
      {state.ok && <Alert tone="green">{state.ok}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={toggle}>{tv.on ? "Switch off" : "Switch on"}</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={remove}>Remove TV login</Button>
      </div>
      {msg.error && <Alert>{msg.error}</Alert>}
      {msg.ok && <Alert tone="green">{msg.ok}</Alert>}
    </div>
  );
}
