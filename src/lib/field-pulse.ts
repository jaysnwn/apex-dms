// Shared by the salesman app's pulse endpoint and the phone. No secrets here.

import type { DeviceState } from "@/lib/device";

export type { DeviceState };
export type Note = { id: string; kind: string; title: string; body: string | null; url: string | null; tone: string; created_at: string; read_at: string | null };
export type Pulse = { device: DeviceState; unread: number; latest: Note[] };
