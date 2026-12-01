import { describe, expect, it } from "vitest";
import { detectColumns, findHeader, matchCompany, parseText, planImport, sameCompany, toRows, type Known } from "@/lib/outreach/import-list";

// SYNTHETIC data only.
const known: Known[] = [
  { name: "Rina", company: "PT SYNTHETIC SEALS", role: "IMDS PIC 1 · Engineering", group: "pic", address: "6281200000101" },
  { name: "Staff", company: "PT SYNTHETIC SEALS", role: "Marketing staff", group: "staff", address: "6281200000102" },
  { name: "Budi", company: "SYNTHETIC STEEL INDONESIA", role: "IMDS PIC 1", group: "pic", address: "6281300000101" },
];

describe("import a target list", () => {
  it("reads a titled Excel paste: name, supplier, phone, e-mail, extra fields", () => {
    const rows = parseText("No\tSupplier\tPIC\tNo HP / WA\tEmail\tLevel\n1\tPT Synthetic Seals\tRina\t0812 0000 0101\trina@seals.example.invalid\tLevel 1\n2\tSynthetic Steel\t\t\t\tLevel 2");
    const h = findHeader(rows); expect(h).toBe(0);
    const cols = detectColumns(rows, h);
    expect(cols.map((c) => c.role)).toEqual(["skip", "company", "name", "phone", "email", "field"]);
    const people = toRows(rows, h, cols);
    expect(people[0]).toMatchObject({ name: "Rina", company: "PT Synthetic Seals", phones: ["0812 0000 0101"], emails: ["rina@seals.example.invalid"], values: { level: "Level 1" } });
    const plan = planImport(people, "whatsapp", known, { fromDatabase: true, everyone: false });
    expect(plan.map((p) => [p.status, p.address])).toEqual([["ready", "6281200000101"], ["matched", "6281300000101"]]);
    expect(plan[1].values).toMatchObject({ supplier: "Synthetic Steel", level: "Level 2" });
  });
  it("a plain list of supplier names: matched to the database, IMDS PIC first, or all contacts", () => {
    const rows = parseText("PT Synthetic Seals\nUnknown Maker\n");
    const cols = detectColumns(rows, findHeader(rows));
    expect(cols[0].role).toBe("company");
    const people = toRows(rows, findHeader(rows), cols);
    expect(planImport(people, "whatsapp", known, { fromDatabase: true, everyone: false }).map((p) => [p.status, p.name])).toEqual([["matched", "Rina"], ["missing", "Unknown Maker"]]);
    expect(planImport(people, "whatsapp", known, { fromDatabase: true, everyone: true }).filter((p) => p.status === "matched")).toHaveLength(2);
    expect(planImport(people, "whatsapp", known, { fromDatabase: false, everyone: false }).every((p) => p.status === "missing")).toBe(true);
  });
  it("finds columns by content when there are no titles, and handles CSV quotes / semicolons", () => {
    const rows = parseText('"Synthetic Seals, PT";rina@seals.example.invalid;0812 0000 0101\nSynthetic Steel;budi@steel.example.invalid;0813 0000 0101');
    const cols = detectColumns(rows, findHeader(rows));
    expect(cols.map((c) => c.role)).toEqual(["company", "email", "phone"]);
    const people = toRows(rows, -1, cols);
    expect(people.map((p) => p.company)).toEqual(["Synthetic Seals, PT", "Synthetic Steel"]);
    expect(planImport(people, "email", known, { fromDatabase: true, everyone: false }).map((p) => p.address)).toEqual(["rina@seals.example.invalid", "budi@steel.example.invalid"]);
  });
  it("matches company names loosely but not wrongly", () => {
    expect(sameCompany("Astra Otoparts Div Nusametal", "ASTRA OTOPARTS TBK DIV NUSAMETAL")).toBe(true);
    expect(sameCompany("Surya Alam", "SURYA ALAM UD")).toBe(true);
    // Two real, different companies: the exact name wins, never the look-alike.
    const tt: Known[] = [{ name: "A", company: "TOYOTA TSUSHO INDONESIA", role: "PIC", group: "pic", address: "1" }, { name: "B", company: "TOYOTA TSUSHO METAL INDONESIA", role: "PIC", group: "pic", address: "2" }];
    expect(matchCompany(tt, "Toyota Tsusho Indonesia").map((k) => k.address)).toEqual(["1"]);
    expect(matchCompany(tt, "Toyota Tsusho Metal Indonesia").map((k) => k.address)).toEqual(["2"]);
    expect(matchCompany(tt, "Toyota Tsusho").map((k) => k.address)).toEqual(["1"]); // same distinctive words
    expect(matchCompany(tt, "Tsusho")).toEqual([]); // ambiguous: not guessed
    expect(sameCompany("Sumi Rubber Indonesia", "Sumi Indo Wiring Systems")).toBe(false);
  });
});
