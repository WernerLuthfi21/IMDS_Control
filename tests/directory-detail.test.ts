import { describe, expect, it } from "vitest";
import { mergeDirectoryWorkbook } from "@/lib/tracker/directory-import";
import { phonesIn } from "@/lib/followup/directory";
import { trackerCell } from "@/lib/tracker/shared-master";

// SYNTHETIC rows shaped like the TMMIN supplier database (ALL SUPPLIER sheet); no real names or numbers.
const H4 = ["", "", "", "", "", "", "", "", "", "", "", "TOP MANAGEMENT", "", "", "", "", "", "", "", "", "MIDDLE MANAGEMENT / PIC", "", "", "", "", "", "", "", "", "", "", "", "", "PIC IMDS"];
const H5 = ["Supplier Type", "No", "Company Name", "VENDOR CODE", "Head Quarter Company", "Headquarter Location (Country)", "Indonesia Headquarter (Province)", "1st Plant Address (In Indonesia)", "2nd Plant Address (In Indonesia)", "3rd Plant Address (In Indonesia)", "Correspondance Address (In Indonesia)",
  "President Director Name", "President Director Email Address", "President Director Mobile Phone", "Vice President Name", "Vice President Email Address", "Vice President Mobile Phone", "Marketing Director Name", "Marketing Director Email Address", "Marketing Director Mobile Phone",
  "Marketing General Manager Name", "Marketing General Manager Email", "Marketing General Manager Mobile", "Marketing Department Head Name", "Marketing Department Head Email", "Marketing Department Head Mobile", "Marketing Supervisor Name", "Marketing Supervisor Email", "Marketing Supervisor Mobile Phone",
  "Marketing Staff Name [PIC to TMMIN]", "Marketing Staff Email Address [PIC to TMMIN]", "Marketing Staff Mobile Phone [PIC to TMMIN]", "", "Name", "Position", "Email", "Phone", "Name 2", "Position", "Email 2", "Phone 2"];
const ROW = ["COMPONENT", "1", "SYNTHETIC PARTS INDONESIA", "S100", "Synthetic Holdings", "Japan", "Karawang Suppliers", "Jl. Contoh 1", "Jl. Contoh 2", "", "Jl. Surat 3",
  "Pres Dir", "pd@syn.example.invalid", "0811 0000 0001", "x", "x", "x", "Mkt Dir", "md@syn.example.invalid", "0811 0000 0002", "GM", "gm@syn.example.invalid", "0811 0000 0003", "x", "x", "x", "Spv", "spv@syn.example.invalid", "0811 0000 0004",
  "Staff", "staff@syn.example.invalid", "+62 811-0000-0005 ; +62 811-0000-0006", "True", "Eng One", "Engineering - Development", "eng@syn.example.invalid", "0811-0000-0007", "", "", "", ""];

describe("supplier database import keeps details", () => {
  it("reads people, engineer positions and company details", () => {
    const d = mergeDirectoryWorkbook({ entries: {} } as never, [{ name: "ALL SUPPLIER", rows: [["TMMIN SUPPLIER DATABASE"], [], [], H4, H5, ROW] }], false);
    const e = Object.values(d.entries || {})[0];
    expect(e).toMatchObject({ name: "SYNTHETIC PARTS INDONESIA", code: "S100", type: "COMPONENT" });
    expect(e.f).toMatchObject({ hq: "Synthetic Holdings", hq_country: "Japan", region: "Karawang Suppliers", plant1: "Jl. Contoh 1", plant2: "Jl. Contoh 2", addr: "Jl. Surat 3",
      pd_name: "Pres Dir", md_email: "md@syn.example.invalid", pic1_name: "Eng One", pic1_position: "Engineering - Development", pic1_email: "eng@syn.example.invalid", pic1_phone: "0811-0000-0007" });
    expect(e.f?.vp_name).toBeUndefined(); expect(e.f?.plant3).toBeUndefined();
  });
  it("keeps the visible text of hyperlink, rich-text and date cells", () => {
    expect(trackerCell({ text: "eng@syn.example.invalid", hyperlink: "mailto:eng@syn.example.invalid" })).toBe("eng@syn.example.invalid");
    expect(trackerCell({ text: "", hyperlink: "mailto:x@syn.example.invalid" })).toBe("x@syn.example.invalid");
    expect(trackerCell({ richText: [{ text: "Eng " }, { text: "One" }] })).toBe("Eng One");
    expect(trackerCell(new Date("2026-08-19T00:00:00Z"))).toBe("2026-08-19");
    expect(trackerCell({ formula: "A1", result: 5 })).toBe("5");
  });
  it("finds every number in a phone cell, with its label", () => {
    expect(phonesIn("+62 811-0000-0005 ; +62 811-0000-0006").map((p) => p.number)).toEqual(["+62 811-0000-0005", "+62 811-0000-0006"]);
    expect(phonesIn("Aris : +62 896-0000-0001, Adi : +62 896-0000-0002")).toEqual([{ label: "Aris", number: "+62 896-0000-0001" }, { label: "Adi", number: "+62 896-0000-0002" }]);
    expect(phonesIn("wa.me/6281100000008").map((p) => p.number)).toEqual(["6281100000008"]);
    expect(phonesIn("08121900001 081381500002").map((p) => p.number)).toEqual(["08121900001", "081381500002"]);
    expect(phonesIn("x")).toEqual([]); expect(phonesIn("021 123")).toEqual([]);
  });
});
