// Typed entry for the WhatsApp helpers shared with the legacy Tracker (single source: private/whatsapp-core.js).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const core = require("../../private/whatsapp-core.js") as WaCore;
export type WaRecipient = { phone: string; name: string; role: string; group: "pic" | "mid"; mobile: boolean };
export type WaPart = { partNo: string; partName?: string; model?: string; targetDate?: Date | null; status?: string; pastDue?: boolean };
export type WaCore = {
  normPhone(v: unknown): string; splitPhones(v: unknown): string[]; isMobile(d: string): boolean; mask(d: string): string; pretty(d: string): string;
  recipients(entry: unknown, opts?: { fallbackMid?: boolean }): WaRecipient[]; pick(list: WaRecipient[], mode: "first" | "all"): WaRecipient[];
  fill(t: string, ctx: Record<string, unknown>): string; partList(parts: WaPart[], max?: number, fmt?: (d: Date) => string): string; clip(t: string): string;
  link(phone: string, text: string, where: "web" | "app" | "link"): string; daysSince(iso: string, now?: number): number | null;
  greeting(now?: Date): string; greetingEn(now?: Date): string; TEMPLATES: { id: string; name: string; body: string }[]; COMMUNITY: string; MAX_TEXT: number;
};
export const WA: WaCore = core;
