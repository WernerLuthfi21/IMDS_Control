// The TMMIN team that signs and receives (CC) every Tracker e-mail. Editable in Tracker → Templates → Signature &
// layout ("Senders"); this list is only the default. Addresses that moved are rewritten wherever they are stored.
export const TEAM: Record<string, string> = { Aiko: "aiko.barjera@toyota.co.id", Ayu: "eka.ayu@toyota.co.id", Jasmin: "emd.magang10@toyota.co.id", Werner: "emd.magang9@toyota.co.id" };

/** Old address → new address (people who changed mailbox). Applied to stored settings when they are read. */
export const MOVED_EMAILS: Record<string, string> = { "emd.magang3@toyota.co.id": "aiko.barjera@toyota.co.id" };
export const moveEmail = (e: string) => MOVED_EMAILS[e.trim().toLowerCase()] || e.trim();

const EMAIL = /^[^@\s;,<>]+@[^@\s;,<>]+\.[^@\s;,<>]+$/;
/** Name → e-mail; at most 20; invalid entries dropped; moved addresses rewritten. Missing → the default team. */
export function cleanTeam(v: unknown): Record<string, string> {
  if (v === undefined || v === null) return { ...TEAM };
  const out: Record<string, string> = {};
  if (typeof v !== "object" || Array.isArray(v)) return { ...TEAM };
  for (const [k, e] of Object.entries(v as Record<string, unknown>).slice(0, 20)) {
    const name = String(k).replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 40), email = moveEmail(String(e ?? "")).slice(0, 120);
    if (name && EMAIL.test(email)) out[name] = email;
  }
  return Object.keys(out).length ? out : { ...TEAM };
}
/** The team of a configuration (or the default). */
export const teamOf = (cfg?: { team?: Record<string, string> } | null) => (cfg?.team && Object.keys(cfg.team).length ? cfg.team : TEAM);
