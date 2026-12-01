// Import a target list from any table (Excel, CSV, pasted from Excel / e-mail): find the header row, recognise the
// columns (name, company, phone, e-mail, position) by their title or, failing that, by what the cells hold, and turn
// every row into a recipient. Rows without a number / e-mail can be matched by company to the contacts the app
// already knows. Every other column becomes a {field} for the message. Pure functions, unit-tested.
import { nameKey, phonesIn } from "@/lib/followup/directory";
import { normalizeAddress } from "@/lib/comm/quick";
import type { Channel } from "@/lib/outreach/templates";

export type Role = "name" | "company" | "phone" | "email" | "position" | "skip" | "field";
export type Column = { index: number; title: string; role: Role; key: string };
export type ImportRow = { line: number; name: string; company: string; position: string; phones: string[]; emails: string[]; values: Record<string, string> };
export type Known = { name: string; company: string; role: string; group: string; address: string; values?: Record<string, string> };
export type Planned = { line: number; status: "ready" | "matched" | "missing"; name: string; company: string; address: string; how: string; values: Record<string, string> };

const TITLES: [Role, RegExp][] = [
  ["email", /e-?mail|surel|mail address/i],
  ["phone", /\b(phone|hp|wa|whatsapp|mobile|telp|telepon|no\.? ?(hp|wa|telp))\b|nomor/i],
  ["company", /supplier|company|perusahaan|vendor|maker|^pt$|nama (pt|perusahaan)/i],
  ["position", /jabatan|position|posisi|role|title|dept/i],
  ["name", /\b(nama|name|pic|contact|kontak|person|cp)\b/i],
  ["skip", /^(no\.?|#|nomor urut|seq)$/i],
];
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
    else if (share((c) => /@/.test(c)) > 0.5) role = "email";
    else if (share((c) => phonesIn(c).length > 0 && !/[a-z]{4,}/i.test(c.replace(/wa\.me/gi, ""))) > 0.5) role = "phone";
    else if (share((c) => /^\d{1,4}\.?$/.test(c)) > 0.8) role = "skip";
    // The first plain-text column of a list without titles is the company (a list of suppliers).
    if (!cells.length && !title) role = "skip";
    // One column per main role; later duplicates become fields (e.g. "Email 2").
    if (["name", "company", "position"].includes(role) && used.has(role)) role = "field";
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
    for (const c of cols) if (c.role === "field" && clean(r[c.index])) row.values[c.key] = clean(r[c.index]);
    if (!row.name && !row.company && !row.phones.length && !row.emails.length) return;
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
/** Each row → a recipient: its own number / e-mail, else (if asked) the best known contact of that company. */
export function planImport(rows: ImportRow[], channel: Channel, known: Known[], opts: { fromDatabase: boolean; everyone: boolean }): Planned[] {
  const out: Planned[] = [];
  for (const r of rows) {
    const own = (channel === "email" ? r.emails : r.phones).map((a) => normalizeAddress(channel, a)).filter(Boolean);
    const values = { ...r.values, ...(r.company ? { supplier: r.company } : {}), ...(r.position ? { position: r.position } : {}) };
    if (own.length) { for (const a of [...new Set(own)]) out.push({ line: r.line, status: "ready", name: r.name || r.company || a, company: r.company, address: a, how: "from the list", values }); continue; }
    if (!opts.fromDatabase || !r.company) { out.push({ line: r.line, status: "missing", name: r.name || r.company, company: r.company, address: "", how: r.company ? "no " + (channel === "email" ? "e-mail" : "number") + " in the list" : "no supplier and no " + (channel === "email" ? "e-mail" : "number"), values }); continue; }
    const hits = matchCompany(known, r.company);
    const byName = r.name ? hits.filter((k) => k.name.toLowerCase().includes(r.name.toLowerCase())) : [];
    const ranked = (byName.length ? byName : hits).slice().sort((a, b) => PREFER.indexOf(a.group) - PREFER.indexOf(b.group));
    const pick = opts.everyone ? [...new Map(ranked.map((k) => [k.address, k])).values()] : ranked.slice(0, 1);
    if (!pick.length) { out.push({ line: r.line, status: "missing", name: r.name || r.company, company: r.company, address: "", how: "supplier not found in the database", values }); continue; }
    for (const k of pick) out.push({ line: r.line, status: "matched", name: k.name, company: k.company || r.company, address: k.address, how: k.role, values: { ...(k.values || {}), ...values } });
  }
  return out;
}
