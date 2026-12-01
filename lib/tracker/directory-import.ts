import {
  findEntry,
  nameKey,
  STRATA,
  COMPANY_INFO,
  type DirEntry,
} from "@/lib/followup/directory";
import { trackerCell } from "./shared-master";
import type { TrackerDirectoryData } from "./directory-export";

type Sheet = { name: string; rows: string[][] };
type ImportedEntry = DirEntry & { src?: string; at?: string };
const cleanContact = (s: string | undefined) => {
  const value = (s || "").replace(/^wa\.me\//i, "");
  return /^(x|-|—|–|0|none|n\/a|#n\/a|false|true|\.+)$/i.test(value)
    ? ""
    : value;
};
const hasMail = (s: string) =>
  s.split(/[;,\s]+/).some((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
const header = (rows: string[][], predicate: (values: string[]) => boolean) =>
  rows
    .slice(0, 15)
    .findIndex((row) => predicate(row.map((v) => v.toLowerCase())));
const databaseHeader = (r: string[]) =>
  r.includes("company name") &&
  r.some((k) => k.startsWith("president director"));
const buyerHeader = (r: string[]) =>
  r.includes("buyer") && r.some((k) => k.startsWith("supp"));
const peopleColumns = {
  pd: "president director",
  vp: "vice president",
  md: "marketing director",
  gm: "marketing general manager",
  dph: "marketing department head",
  spv: "marketing supervisor",
  staff: "marketing staff",
};
function supplierRows(sheets: Sheet[], sheet: Sheet, index: number) {
  const fields = sheet.rows[index].map((k) => k.toLowerCase());
  const groups = (sheet.rows[index - 1] ?? []).map((k) => k.toLowerCase());
  const specs: Record<string, number> = {};
  Object.entries(peopleColumns).forEach(([person, prefix]) => {
    for (const [field, pattern] of Object.entries({
      name: /name/,
      email: /email/,
      phone: /mobile|phone/,
    }))
      specs[person + "_" + field] = fields.findIndex(
        (k) => k.startsWith(prefix) && pattern.test(k),
      );
  });
  let first = groups.indexOf("pic imds");
  if (first < 0)
    first = fields.findIndex(
      (k, i) =>
        k === "name" &&
        i > fields.findIndex((v) => v.startsWith("marketing staff")),
    );
  if (first >= 0)
    for (let i = 0; i < 3; i++)
      ["name", "position", "email", "phone"].forEach((k, n) => {
        specs["pic" + (i + 1) + "_" + k] = first + i * 4 + n;
      });
  specs.pic_extra = fields.findIndex((k) => k.includes("additional email"));
  // Company details (not people), first matching column by position.
  for (const [key, test] of [
    ["hq", (k: string) => k.startsWith("head quarter company") || k.startsWith("headquarter company")],
    ["hq_country", (k: string) => k.startsWith("headquarter location")],
    ["region", (k: string) => k.startsWith("indonesia headquarter")],
    ["plant1", (k: string) => k.startsWith("1st plant")],
    ["plant2", (k: string) => k.startsWith("2nd plant")],
    ["plant3", (k: string) => k.startsWith("3rd plant")],
    ["addr", (k: string) => k.startsWith("correspond")],
  ] as const)
    specs[key] = fields.findIndex(test);
  const rows = sheet.rows
    .slice(index + 1)
    .filter((r) => r[fields.indexOf("company name")])
    .map((r) => {
      const f: Record<string, string> = {};
      Object.entries(specs).forEach(([key, column]) => {
        const v = cleanContact(r[column]);
        if (v) f[key] = v;
      });
      return {
        name: r[fields.indexOf("company name")],
        code: (r[fields.indexOf("vendor code")] || "").replace(/^#n\/a$/i, ""),
        type: r[fields.indexOf("supplier type")] || "",
        f,
      };
    });
  for (const kind of ["direct material", "wa community"]) {
    const extra = sheets.find((s) => s.name.toLowerCase().includes(kind));
    if (!extra) continue;
    const direct = kind === "direct material";
    const i = header(extra.rows, (h) =>
      direct
        ? h.includes("supplier name") && h.includes("pic name")
        : h.includes("company name"),
    );
    if (i < 0) continue;
    const cols = extra.rows[i].map((v) => v.toLowerCase());
    for (const values of extra.rows.slice(i + 1)) {
      const read = (k: string) => cleanContact(values[cols.indexOf(k)]);
      const entry = rows.find(
        (s) =>
          nameKey(s.name) ===
          nameKey(read(direct ? "supplier name" : "company name")),
      );
      if (!entry) continue;
      if (direct) {
        if (
          hasMail(entry.f.pic1_email || "") ||
          hasMail(entry.f.pic2_email || "") ||
          !hasMail(read("email address"))
        )
          continue;
        for (const [k, col] of Object.entries({
          pic1_name: "pic name",
          pic1_position: "position",
          pic1_email: "email address",
          pic1_phone: "mobile phone",
        })) {
          const v = read(col);
          if (v) entry.f[k] = v;
          else if (k !== "pic1_name") delete entry.f[k];
        }
      } else {
        if (
          values[
            cols.findIndex((k) => k.startsWith("added"))
          ]?.toLowerCase() === "true"
        )
          entry.f.wa_added = "1";
        const members = cols
          .flatMap((k, n) =>
            k.startsWith("members") ? [cleanContact(values[n])] : [],
          )
          .filter(Boolean)
          .join(", ");
        if (members) entry.f.wa_members = members;
      }
    }
  }
  return rows;
}

export function mergeDirectoryWorkbook(
  original: TrackerDirectoryData,
  sheets: Sheet[],
  keep: boolean,
): TrackerDirectoryData {
  const next = structuredClone(original);
  const entries: Record<string, ImportedEntry> = (next.entries ??= {});
  const buyers = (next.buyers ??= {});
  const now = new Date().toISOString();
  const fields = [
    ...Object.values(STRATA)
      .flat()
      .flatMap((p) =>
        ["name", "position", "email", "phone"].map((c) => p + "_" + c),
      ),
    "pic_extra",
    "wa_added",
    "wa_members",
    ...COMPANY_INFO.map(([k]) => k),
  ];
  for (const sheet of sheets) {
    const db = header(sheet.rows, databaseHeader);
    if (db >= 0) {
      const main =
        sheets.find(
          (s) =>
            s.name === "ALL SUPPLIER" && header(s.rows, databaseHeader) >= 0,
        ) ?? sheet;
      for (const row of supplierRows(
        sheets,
        main,
        header(main.rows, databaseHeader),
      )) {
        const match = findEntry({ entries }, row.name, row.code);
        const key =
          match && match.how !== "fuzzy" ? match.key : nameKey(row.name);
        const e = (entries[key] ??= {
          name: row.name,
          src: "database",
          f: {},
          m: {},
        });
        e.name = row.name;
        e.code = row.code || e.code || "";
        e.type = row.type || e.type || "";
        if (e.src === "buyer") e.src = "database";
        const f = (e.f ??= {});
        fields.forEach((k) => {
          if (keep && e.m?.[k]) return;
          if (row.f[k]) f[k] = row.f[k];
          else delete f[k];
        });
        e.at = now;
      }
      return next;
    }
    const hi = header(sheet.rows, buyerHeader);
    if (hi < 0) continue;
    const cols = sheet.rows[hi].map((k) => k.toLowerCase());
    const heads = new Set(
      sheets
        .filter((s) => s !== sheet)
        .flatMap((s) => s.rows.slice(0, 5).flat())
        .filter(
          (v) =>
            v.length < 40 &&
            /[A-Za-z]/.test(v) &&
            !/^(no\.?|supplier\s*|buyer representative)$/i.test(v),
        ),
    );
    for (const r of sheet.rows.slice(hi + 1)) {
      const name = r[cols.findIndex((k) => k.includes("supplier name"))],
        buyer = r[cols.indexOf("buyer")],
        code =
          r[
            cols.findIndex((k) => k.startsWith("supp") && k.includes("code"))
          ] || "";
      if (!name || !buyer) continue;
      const full = [...heads].filter((h) =>
        h.toLowerCase().includes(buyer.toLowerCase()),
      );
      const b = (buyers[buyer] ??= {});
      if (!b.full && full.length === 1) b.full = full[0];
      const key = findEntry({ entries }, name, code)?.key ?? nameKey(name);
      const e = (entries[key] ??= {
        name: name.replace(/^PT\.?\s*/i, "").trim(),
        code,
        src: "buyer",
        type: "",
        f: {},
        m: {},
        at: now,
      });
      if (!keep || !e.m?.buyer) (e.f ??= {}).buyer = buyer;
      if (!e.code && code && !/^none$/i.test(code)) e.code = code;
      e.at = now;
    }
    return next;
  }
  throw new Error("Expected the supplier database or a PUD buyer list.");
}

export async function importDirectoryWorkbook(
  data: TrackerDirectoryData,
  file: File,
  keep: boolean,
) {
  const { Workbook } = await import("exceljs");
  const book = new Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  const sheets = book.worksheets.map((sheet) => {
    const rows: string[][] = [];
    for (
      let n = 1;
      n <= Math.min(2000, sheet.actualRowCount ? sheet.rowCount : 0);
      n++
    ) {
      const row = sheet.getRow(n);
      rows.push(
        Array.from({ length: row.cellCount }, (_, c) => {
          const cell = row.getCell(c + 1);
          return cell.isMerged && cell.master.address !== cell.address
            ? ""
            : trackerCell(cell.value);
        }),
      );
    }
    return { name: sheet.name, rows };
  });
  return mergeDirectoryWorkbook(data, sheets, keep);
}
