import type { Limits, Schedule } from "./types";


/** Local calendar parts of an instant in a time zone (IANA), via Intl — no fixed offsets. */
export function localParts(d: Date, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute), dow };
}
/** The instant of a local wall-clock time in a zone (searches the offset; exact for zones without DST, and DST-safe within an hour). */
export function zonedInstant(date: string, hour: number, minute: number, tz: string): Date {
  const guess = new Date(`${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00Z`);
  const lp = localParts(guess, tz), diff = (Date.parse(`${lp.date}T${String(lp.hour).padStart(2, "0")}:${String(lp.minute).padStart(2, "0")}:00Z`) - guess.getTime());
  return new Date(guess.getTime() - diff);
}

/** Slots (ISO, UTC) of a schedule between two instants. `relative` needs the anchor value (e.g. the training start). */
export function slotsBetween(s: Schedule, from: Date, to: Date, limits: Limits, anchor?: string): string[] {
  const out: string[] = [];
  if (s.kind === "once") { const t = Date.parse(s.at); if (t > from.getTime() - 1 && t <= to.getTime()) out.push(new Date(t).toISOString()); }
  else if (s.kind === "relative") { if (anchor) { const t = Date.parse(anchor) + s.offsetHours * 3600_000; if (t > from.getTime() - 1 && t <= to.getTime()) out.push(new Date(t).toISOString()); } }
  else {
    const end = s.until ? Math.min(to.getTime(), Date.parse(s.until)) : to.getTime();
    for (let day = new Date(from.getTime() - 86400_000); day.getTime() <= end + 86400_000; day = new Date(day.getTime() + 86400_000)) {
      const lp = localParts(day, limits.tz);
      if (!onDay(s.rrule, lp.date, lp.dow)) continue;
      const t = zonedInstant(lp.date, s.rrule.hour, s.rrule.minute, limits.tz).getTime();
      if (t >= from.getTime() && t <= end && !out.includes(new Date(t).toISOString())) out.push(new Date(t).toISOString());
    }
  }
  return out.filter((iso) => !limits.skipDates.includes(localParts(new Date(iso), limits.tz).date)).sort();
}

const dayNo = (iso: string) => Math.floor(Date.parse(iso + "T00:00:00Z") / 86400_000);
/** Does a recurring rule fire on this local date? */
export function onDay(r: Extract<Schedule, { kind: "recurring" }>["rrule"], date: string, dow: number): boolean {
  const days = r.byDay || [];
  if (r.freq === "daily") return !days.length || days.includes(dow);
  if (r.freq === "weekly") return days.includes(dow);
  if (r.freq === "biweekly") {
    if (!days.includes(dow)) return false;
    const a = r.anchor || date, monday = (n: number) => n - ((new Date(n * 86400_000).getUTCDay() + 6) % 7);
    return Math.abs(Math.round((monday(dayNo(date)) - monday(dayNo(a))) / 7)) % 2 === 0;
  }
  const [y, m, d] = date.split("-").map(Number), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (r.monthDay) return d === Math.min(r.monthDay, last);
  if (!days.includes(dow)) return false;
  const w = r.monthWeek || 1;
  return w === 5 ? d + 7 > last : Math.ceil(d / 7) === w;
}

/** Inside quiet hours (local)? Quiet "21:00"–"07:00" wraps midnight. */
export function inQuietHours(at: Date, limits: Limits): boolean {
  if (!limits.quiet) return false;
  const lp = localParts(at, limits.tz), m = lp.hour * 60 + lp.minute;
  const [fh, fm] = limits.quiet.from.split(":").map(Number), [th, tm] = limits.quiet.to.split(":").map(Number);
  const a = fh * 60 + fm, b = th * 60 + tm;
  return a <= b ? m >= a && m < b : m >= a || m < b;
}

/** Slots that are due now. A slot missed for longer than `graceMinutes` (server down, cron skipped) is not sent late:
 *  it is returned in `missed` so the run is recorded as skipped and an operator sees it. */
export function dueSlots(s: Schedule, lastChecked: Date, now: Date, limits: Limits, graceMinutes: number, anchor?: string) {
  const all = slotsBetween(s, lastChecked, now, limits, anchor), cut = now.getTime() - graceMinutes * 60_000;
  return { due: all.filter((x) => Date.parse(x) >= cut), missed: all.filter((x) => Date.parse(x) < cut) };
}
