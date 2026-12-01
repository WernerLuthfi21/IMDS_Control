import { describe, expect, it } from "vitest";
import { checkEmail, checkPhone } from "@/lib/comm/address-check";
import { normalizePhone } from "@/lib/comm/quick";
import { applyEdits, detectColumns, findHeader, parseText, planImport, sendable, toRows } from "@/lib/outreach/import-list";

// SYNTHETIC numbers only.
describe("number check before sending", () => {
  it("keeps good Indonesian numbers, fixes a lost 0 or an extra 0, asks about +8…", () => {
    expect(checkPhone("0812 0000 0101")).toMatchObject({ address: "6281200000101", state: "ok" });
    expect(checkPhone("+62 812-0000-0101")).toMatchObject({ address: "6281200000101", state: "ok" });
    expect(checkPhone("81200000101")).toMatchObject({ address: "6281200000101", state: "fixed" }); // Excel dropped the 0
    expect(checkPhone("+62 0812 0000 0101")).toMatchObject({ address: "6281200000101", state: "fixed" });
    const plus8 = checkPhone("+81200000101");
    expect(plus8).toMatchObject({ address: "6281200000101", state: "check" });
    expect(plus8.note).toMatch(/Japan/);
  });
  it("flags landlines, wrong lengths and unclear numbers; accepts foreign numbers with a code", () => {
    expect(checkPhone("021 5550 0101").state).toBe("check");
    expect(checkPhone("0812 000").state).toBe("bad");
    expect(checkPhone("0812 0000 0101 0101 99").state).toBe("bad");
    expect(checkPhone("6281200").state).toBe("bad");
    expect(checkPhone("62 812 00001").state).toBe("check");
    expect(checkPhone("+65 6000 0101")).toMatchObject({ address: "6560000101", state: "ok" });
    expect(checkPhone("5550 0101 77").state).toBe("check");
  });
  it("manual typing also repairs a lost 0 but leaves +81 foreign", () => {
    expect(normalizePhone("81200000101")).toBe("6281200000101");
    expect(normalizePhone("+81 3 0000 0101")).toBe("81300000101");
  });
  it("cleans e-mails and flags typos", () => {
    expect(checkEmail("mailto:Rina@Seals.example.com.")).toMatchObject({ address: "rina@seals.example.com", state: "fixed" });
    expect(checkEmail("rina@seals").state).toBe("bad");
    expect(checkEmail("rina@gmial.com").state).toBe("check");
  });
});

describe("import: one supplier, each number with its own person", () => {
  const rows = parseText([
    "Segmen\tSupplier\tKontak utama\tJabatan\tWhatsApp\tEmail\tCadangan (jabatan)\tWA cadangan\tEmail cadangan",
    "A\tPT Synthetic Seals\tRina\tEngineering\t0812 0000 0101\trina@seals.example.com\tQA Manager\t81300000102\tqa@seals.example.com",
    "A\tPT Synthetic Steel\tBudi\tEngineer\t+81200000201\t\tDedi\t0812 0000 0101\t",
  ].join("\n"));
  const h = findHeader(rows), cols = detectColumns(rows, h), people = toRows(rows, h, cols);
  it("recognises the backup columns", () => {
    expect(cols.map((c) => c.role)).toEqual(["field", "company", "name", "position", "phone", "email", "name2", "phone2", "email2"]);
    expect(people[0].backup).toMatchObject({ phones: ["81300000102"], emails: ["qa@seals.example.com"] });
  });
  it("names the backup by its own name or the supplier, never the main contact; checks every number; same number once", () => {
    const plan = planImport(people, "whatsapp", [], { fromDatabase: true, everyone: false });
    expect(plan.map((p) => [p.company, p.name, p.who, p.address, p.check])).toEqual([
      ["PT Synthetic Seals", "Rina", "main", "6281200000101", "ok"],
      ["PT Synthetic Seals", "PT Synthetic Seals", "backup", "6281300000102", "fixed"],
      ["PT Synthetic Steel", "Budi", "main", "6281200000201", "check"],
      // Dedi's number is Rina's: listed once only
    ]);
    expect(plan[1].position).toBe("QA Manager");
    expect(sendable(plan).map((p) => p.address)).toEqual(["6281200000101", "6281300000102"]);
    // Confirm or correct the doubtful one, then it goes in.
    const key = plan[2].key;
    expect(sendable(applyEdits(plan, "whatsapp", {}, new Set([key])))).toHaveLength(3);
    const edited = applyEdits(plan, "whatsapp", { [key]: "0812 0000 0201" }, new Set());
    expect(edited[2]).toMatchObject({ address: "6281200000201", check: "ok", note: "corrected by you" });
    expect(planImport(people, "whatsapp", [], { fromDatabase: true, everyone: false, backups: false }).some((p) => p.who === "backup")).toBe(false);
  });
});
