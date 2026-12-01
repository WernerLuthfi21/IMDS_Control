// Import a target list from any table (Excel, CSV, pasted from Excel / e-mail): find the header row, recognise the
// columns (name, company, phone, e-mail, position) by their title or, failing that, by what the cells hold, and turn
// every row into a recipient. Rows without a number / e-mail can be matched by company to the contacts the app
// already knows. Every other column becomes a {field} for the message. Pure functions, unit-tested.
import { nameKey, phonesIn } from "@/lib/followup/directory";
import { checkAddress, type CheckState } from "@/lib/comm/address-check";
import type { Channel } from "@/lib/outreach/templates";

export type Role = "name" | "company" | "phone" | "email" | "position" | "name2" | "phone2" | "email2" | "skip" | "field";
/** One person in a row: the main contact, or the backup ("cadangan") whose number sits in its own columns. */
export type Person = { who: "main" | "backup"; name: string; position: string; phones: string[]; emails: string[] };
export type Column = { index: number; title: string; role: Role; key: string };
export type ImportRow = { line: number; name: string; company: string; position: string; phones: string[]; emails: string[]; backup?: Person; values: Record<string, string> };
export type Known = { name: string; company: string; role: string; group: string; address: string; values?: Record<string, string> };
export type Planned = { line: number; status: "ready" | "matched" | "missing"; who: "main" | "backup" | "database"; name: string; position: string; company: string;
  raw: string; address: string; check: CheckState; note: string; how: string; values: Record<string, string>; key: string };

const TITLES: [Role, RegExp][] = [
  ["email", /e-?mail|surel|mail address/i],
  ["phone", /\b(phone|hp|wa|whatsapp|mobile|telp|telepon|no\.? ?(hp|wa|telp))\b|nomor/i],
  ["company", /supplier|company|perusahaan|vendor|maker|^pt$|nama (pt|perusahaan)/i],
  ["position", /jabatan|position|posisi|role|title|dept/i],
  ["name", /\b(nama|name|pic|contact|kontak|person|cp)\b/i],
  ["skip", /^(no\.?|#|nomor urut|seq)$/i],
];
// A second set of contact columns ("WA cadangan", "Email backup", "PIC 2") belongs to the backup person.
const BACKUP = /cadangan|backup|alternat|kedua|second|pengganti|\b2\b|\(2\)/i;
const EMAIL = /[^@\s;,<>]+@[^@\s;,<>]+\.[^@\s;,<>]+/g;
const clean = (v: unknown) => String(v ?? "").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").trim();
const keyOf = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30) || "col";

/** Text pasted from Excel (tabs) or a CSV / semicolon file → rows of cells. Quotes are respected. */
export function parseText(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim());
  const first = lines[0] || "";
  const sep = first.includes("\t") ? "\t" : (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ";" : ",";
  // A plain list (one supplier / number per line, no separator) stays one column.
  if (!lines.some((l) => l.includes(sep))) return lines.map((l) => [l.trim()]);
  const out: string[][] = [];
  for (const line of lines) {
    const cells: string[] = []; let cur = "", q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
      else if (ch === sep && !q) { cells.push(cur); cur = ""; }
      else cur += ch;
    }
    cells.push(cur); out.push(cells.map(clean));
  }
  return out;
}

/** The header row: within the first 15 rows, the one with the most recognised titles (at least one). */
export function findHeader(rows: string[][]): number {
  let best = -1, score = 0;
  rows.slice(0, 15).forEach((r, i) => {
    const filled = r.filter(Boolean);
    // A one-column list has a header only when that cell is plainly a title ("Supplier", "Nama Perusahaan").
    if (filled.length === 1 && !/^(nama |daftar )?(supplier|company|perusahaan|vendor|pt|nama|name|contact|kontak|pic|nomor|no\.? ?(hp|wa)|email|e-mail)( name| list)?s?$/i.test(filled[0])) return;
    const s = r.filter((c) => c && c.length < 60 && c.split(" ").length <= 6 && TITLES.some(([, re]) => re.test(c))).length;
    if (s > score) { score = s; best = i; }
  });
  return best;
}

/** Roles per column: by title first, then by content (e-mails, numbers, PT-like names). */
export function detectColumns(rows: string[][], header: number): Column[] {
  const width = Math.max(0, ...rows.slice(0, 200).map((r) => r.length));
  const body = rows.slice(header + 1, header + 201);
  const used = new Set<Role>();
  const cols: Column[] = [];
  for (let i = 0; i < width; i++) {
    const title = header >= 0 ? clean(rows[header][i]) : "";
    const cells = body.map((r) => clean(r[i])).filter(Boolean);
    let role: Role = "field";
    const byTitle = TITLES.find(([, re]) => title && re.test(title))?.[0];
    const share = (f: (c: string) => boolean) => (cells.length ? cells.filter(f).length / cells.length : 0);
    if (byTitle) role = byTitle;
    if (byTitle && BACKUP.test(title)) role = byTitle === "phone" ? "phone2" : byTitle === "email" ? "email2" : byTitle === "name" || byTitle === "position" ? "name2" : role;
    else if (share((c) => /@/.test(c)) > 0.5) role = "email";
    else if (share((c) => phonesIn(c).length > 0 && !/[a-z]{4,}/i.test(c.replace(/wa\.me/gi, ""))) > 0.5) role = "phone";
    else if (share((c) => /^\d{1,4}\.?$/.test(c)) > 0.8) role = "skip";
    // The first plain-text column of a list without titles is the company (a list of suppliers).
    if (!cells.length && !title) role = "skip";
    // One column per main role; later duplicates become fields (e.g. "Email 2").
    if (["name", "company", "position", "name2"].includes(role) && used.has(role)) role = "field";
    // A second phone / e-mail column without "backup" in its title still gets its own person only when titled so.
    if (role !== "field" && role !== "skip") used.add(role);
    cols.push({ index: i, title: title || `Column ${i + 1}`, role, key: keyOf(title || `col_${i + 1}`) });
  }
  if (!used.has("company") && !used.has("name")) {
    const firstText = cols.find((c) => c.role === "field");
    if (firstText) firstText.role = "company";
  }
  return cols;
}

/** Rows → people. Blank rows and repeated header rows are dropped. */
export function toRows(rows: string[][], header: number, cols: Column[]): ImportRow[] {
  const out: ImportRow[] = [];
  rows.slice(header + 1).forEach((r, k) => {
    const get = (role: Role) => cols.filter((c) => c.role === role).map((c) => clean(r[c.index])).filter(Boolean);
    const row: ImportRow = { line: header + 2 + k, name: get("name")[0] || "", company: get("company")[0] || "", position: get("position")[0] || "",
      phones: get("phone").flatMap((c) => phonesIn(c).map((p) => p.number)),
      emails: [...get("email"), ...get("field").filter((c) => c.includes("@"))].flatMap((c) => c.match(EMAIL) || []), values: {} };
    const p2 = get("phone2").flatMap((c) => phonesIn(c).map((p) => p.number)), e2 = get("email2").flatMap((c) => c.match(EMAIL) || []);
    if (p2.length || e2.length) { const n2 = get("name2")[0] || ""; row.backup = { who: "backup", name: n2, position: n2, phones: p2, emails: e2 }; }
    for (const c of cols) if (c.role === "field" && clean(r[c.index])) row.values[c.key] = clean(r[c.index]);
    if (!row.name && !row.company && !row.phones.length && !row.emails.length && !row.backup) return;
    if (header >= 0 && cols.every((c) => !clean(r[c.index]) || clean(r[c.index]) === clean(rows[header][c.index]))) return;
    out.push(row);
  });
  return out.slice(0, 2000);
}

const GENERIC = new Set(["INDONESIA", "INDUSTRI", "INDUSTRIES", "INDUSTRY", "MANUFACTURING", "SALES", "DIV", "AND", "THE", "CO", "LTD", "TBK", "PT", "CV", "UD"]);
const tokens = (s: string) => nameKey(s).split(" ").filter((w) => w && !GENERIC.has(w));
/** Same supplier? exact name key, or the shorter name's words all inside the longer (≥ 1 distinctive word). */
export function sameCompany(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (nameKey(a) === nameKey(b)) return true;
  const x = tokens(a), y = tokens(b);
  if (!x.length || !y.length) return false;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  return s.every((w) => l.includes(w));
}

/** Contacts of the supplier named: exact name first, then the same distinctive words, then a unique looser match. */
export function matchCompany(known: Known[], company: string): Known[] {
  const withAddr = known.filter((k) => k.address && k.company);
  const exact = withAddr.filter((k) => nameKey(k.company) === nameKey(company));
  if (exact.length) return exact;
  const t = tokens(company).sort().join(" ");
  const same = withAddr.filter((k) => tokens(k.company).sort().join(" ") === t && t);
  if (same.length) return same;
  const loose = withAddr.filter((k) => sameCompany(k.company, company));
  return new Set(loose.map((k) => nameKey(k.company))).size === 1 ? loose : [];
}

const PREFER = ["pic", "staff", "spv", "dph", "gm", "md", "top", "other"];
const looksLikeName = (s: string) => !!s && !/manager|engineer|staff|head|supervisor|direktur|director|marketing|sales|admin|qa|qc|\bgm\b|kadep|kasie|spv|dept|divisi|bagian/i.test(s);
/**
 * Each row → recipients, grouped by supplier: every number / e-mail with the person it belongs to (main contact, or the
 * backup in its own columns), each checked (fixed / to check / bad). Rows without any address are matched by supplier
 * to the database (if asked). The same address twice in the list is kept once.
 */
export function planImport(rows: ImportRow[], channel: Channel, known: Known[], opts: { fromDatabase: boolean; everyone: boolean; backups?: boolean }): Planned[] {
  const out: Planned[] = [], seen = new Set<string>();
  const noun = channel === "email" ? "e-mail" : "number";
  for (const r of rows) {
    const values = { ...r.values, ...(r.company ? { supplier: r.company } : {}), ...(r.position ? { position: r.position } : {}) };
    const people: Person[] = [{ who: "main", name: r.name, position: r.position, phones: r.phones, emails: r.emails }];
    if (r.backup && opts.backups !== false) people.push(r.backup);
    let own = 0;
    for (const p of people) {
      const list = channel === "email" ? p.emails : p.phones;
      for (const raw of list) {
        const c = checkAddress(channel, raw), dedupe = c.address || raw;
        if (seen.has(dedupe)) continue; seen.add(dedupe); own++;
        // Who to greet: the person's name; a backup known only by position → "<position>"; else the supplier.
        const name = p.who === "main" ? (r.name || r.company) : (looksLikeName(p.name) ? p.name : r.company);
        const position = p.who === "main" ? r.position : (looksLikeName(p.name) ? "" : p.position);
        out.push({ line: r.line, status: "ready", who: p.who, name: name || c.address || raw, position, company: r.company, raw, address: c.address, check: c.state, note: c.note,
          how: p.who === "backup" ? "backup contact" : "main contact", values: { ...values, ...(position ? { position } : {}) }, key: `${r.line}|${p.who}|${raw}` });
      }
    }
    if (own) continue;
    if (people.some((p) => (channel === "email" ? p.emails : p.phones).length)) continue; // only duplicates of addresses already listed
    if (!opts.fromDatabase || !r.company) { out.push({ line: r.line, status: "missing", who: "main", name: r.name || r.company, position: r.position, company: r.company, raw: "", address: "", check: "bad", note: "", how: r.company ? `no ${noun} in the list` : `no supplier and no ${noun}`, values, key: `${r.line}|missing` }); continue; }
    const hits = matchCompany(known, r.company);
    const byName = r.name ? hits.filter((k) => k.name.toLowerCase().includes(r.name.toLowerCase())) : [];
    const ranked = (byName.length ? byName : hits).slice().sort((a, b) => PREFER.indexOf(a.group) - PREFER.indexOf(b.group));
    const pick = (opts.everyone ? [...new Map(ranked.map((k) => [k.address, k])).values()] : ranked.slice(0, 1)).filter((k) => !seen.has(k.address));
    if (!pick.length) { out.push({ line: r.line, status: "missing", who: "main", name: r.name || r.company, position: r.position, company: r.company, raw: "", address: "", check: "bad", note: "", how: hits.length ? "already in the list" : "supplier not found in the database", values, key: `${r.line}|missing` }); continue; }
    for (const k of pick) {
      seen.add(k.address);
      const c = checkAddress(channel, k.address);
      out.push({ line: r.line, status: "matched", who: "database", name: k.name, position: k.role, company: k.company || r.company, raw: k.address, address: c.address, check: c.state, note: c.note, how: k.role, values: { ...(k.values || {}), ...values }, key: `${r.line}|db|${k.address}` });
    }
  }
  return out;
}

/** The plan with corrections typed by the user (key → new number / e-mail) and numbers confirmed as they are. */
export function applyEdits(plan: Planned[], channel: Channel, edits: Record<string, string>, confirmed: Set<string>): Planned[] {
  return plan.map((p) => {
    if (p.status === "missing") return p;
    const typed = edits[p.key];
    const c = typed !== undefined ? checkAddress(channel, typed) : { address: p.address, state: p.check, note: p.note };
    const ticked = c.state === "check" && confirmed.has(p.key);
    if (ticked && typed === undefined) return { ...p, check: "ok", note: "confirmed by you" };
    const state: CheckState = ticked ? "ok" : c.state;
    return { ...p, raw: typed ?? p.raw, address: c.address, check: typed !== undefined && state !== "bad" && state !== "check" ? (c.state === "ok" ? "ok" : "fixed") : state, note: typed !== undefined && c.state !== "check" && c.state !== "bad" ? "corrected by you" : c.note };
  });
}

/** Ready to add: an address, and not waiting for a check. Same address once. */
export function sendable(plan: Planned[]): Planned[] {
  const seen = new Set<string>();
  return plan.filter((p) => p.address && (p.check === "ok" || p.check === "fixed") && !seen.has(p.address) && !!seen.add(p.address));
}
