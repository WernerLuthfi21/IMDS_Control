// WA Relay sending rules, edited in the web app and applied by the bot on its next heartbeat (bot v2+).
export type RelaySettings = { dailyCap: number; minGapSec: number; maxGapSec: number; hours: { from: string; to: string } | null };
export const RELAY_DEFAULTS: RelaySettings = { dailyCap: 60, minGapSec: 25, maxGapSec: 75, hours: { from: "08:00", to: "17:00" } };
export const RECOMMENDED = { dailyCap: 60, minGapSec: 25 };
/** Hard ceiling per WhatsApp number per day (owner decision 2026-12-01: at most 60). */
export const MAX_PER_DAY = 60;
const hhmm = (v: unknown) => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null);

export function sanitizeRelaySettings(v: unknown): RelaySettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const num = (x: unknown, d: number, lo: number, hi: number) => { const n = Math.round(Number(x)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
  const minGapSec = num(o.minGapSec, RELAY_DEFAULTS.minGapSec, 5, 600), maxGapSec = Math.max(minGapSec, num(o.maxGapSec, RELAY_DEFAULTS.maxGapSec, 5, 1800));
  const h = o.hours as { from?: unknown; to?: unknown } | null | undefined;
  const hours = h === null ? null : h && hhmm(h.from) && hhmm(h.to) && h.from !== h.to ? { from: hhmm(h.from)!, to: hhmm(h.to)! } : RELAY_DEFAULTS.hours;
  return { dailyCap: num(o.dailyCap, RELAY_DEFAULTS.dailyCap, 1, MAX_PER_DAY), minGapSec, maxGapSec, hours };
}

/** Is `at` inside the sending hours (Asia/Jakarta by default)? null hours = any time. */
export function inSendingHours(s: RelaySettings, at: Date, tz = "Asia/Jakarta"): boolean {
  if (!s.hours) return true;
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  const [a, b] = [s.hours.from, s.hours.to];
  return a < b ? p >= a && p < b : p >= a || p < b;
}

/** Plain-language risk of a setting, shown next to the inputs. */
export function riskOf(s: RelaySettings): { level: "ok" | "warn" | "high"; text: string } {
  if (s.minGapSec < 10) return { level: "high", text: "High risk: WhatsApp often restricts new numbers that send this much or this fast." };
  if (s.dailyCap > RECOMMENDED.dailyCap || s.minGapSec < RECOMMENDED.minGapSec || !s.hours) return { level: "warn", text: `Above the recommendation (${RECOMMENDED.dailyCap}/day, ${RECOMMENDED.minGapSec}+ s apart, office hours). Raise slowly over several weeks.` };
  return { level: "ok", text: "Recommended: looks like a person sending by hand." };
}
