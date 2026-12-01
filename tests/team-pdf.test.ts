import { describe, expect, it } from "vitest";
import { cleanTeam, moveEmail, TEAM, teamOf } from "@/lib/followup/team";
import { sanitizeConfig } from "@/lib/followup/center";
import { sanitizeAutomation } from "@/lib/followup/schedule";
import { supplierPdf, supplierPdfName } from "@/lib/followup/supplier-pdf";

describe("team / senders", () => {
  it("uses Aiko's new mailbox everywhere and rewrites the old one", () => {
    expect(TEAM.Aiko).toBe("aiko.barjera@toyota.co.id");
    expect(moveEmail("EMD.MAGANG3@toyota.co.id")).toBe("aiko.barjera@toyota.co.id");
    const cfg = sanitizeConfig({ requiredCc: ["emd.magang3@toyota.co.id", "x@toyota.co.id"], team: { Aiko: "emd.magang3@toyota.co.id", Budi: "budi@toyota.co.id", "": "a@b.co", Bad: "nope" } });
    expect(cfg.requiredCc).toEqual(["aiko.barjera@toyota.co.id", "x@toyota.co.id"]);
    expect(cfg.team).toEqual({ Aiko: "aiko.barjera@toyota.co.id", Budi: "budi@toyota.co.id" });
    expect(sanitizeAutomation({ notify: { to: ["emd.magang3@toyota.co.id"] } }).notify.to).toEqual(["aiko.barjera@toyota.co.id"]);
  });
  it("falls back to the default team when nothing valid is saved", () => {
    expect(cleanTeam(undefined)).toEqual(TEAM); expect(cleanTeam({ X: "bad" })).toEqual(TEAM);
    expect(teamOf(sanitizeConfig({}))).toEqual(TEAM);
  });
});

describe("supplier PDF for automatic e-mails", () => {
  it("is named like the Tracker button and never prints spreadsheet errors or formulas", async () => {
    const rows = [{ id: "1", company_name: "PT SYNTHETIC SEALS", vendor_code: "S100", project: "Missing", part_no: "SYN-0001", part_name: "SEAL", imds_status: "Rejected",
      md_id_version: '{"error":"#N/A"}', comment: '{"formula":"VLOOKUP($G2,\'X\'!$B:$G,6,0)"}', main_pic_email: "pic@syn.example.invalid" }];
    const pdf = await supplierPdf("PT SYNTHETIC SEALS", "S100", rows, { models: {}, suppliers: {} }, new Date("2026-12-01T02:00:00Z"));
    expect(pdf.name).toBe(supplierPdfName("PT SYNTHETIC SEALS")); expect(pdf.name).toBe("IMDS_PT_SYNTHETIC_SEALS.pdf");
    const text = pdf.bytes.toString("latin1");
    expect(text.startsWith("%PDF")).toBe(true);
    expect(text).not.toContain("#N/A"); expect(text).not.toContain("VLOOKUP");
  });
  it("only uses the rows of that supplier", async () => {
    const rows = [{ company_name: "A", part_no: "A-1", imds_status: "Rejected" }, { company_name: "B", part_no: "B-1", imds_status: "Rejected" }];
    const text = (await supplierPdf("A", "", rows, {})).bytes.toString("latin1");
    expect(text).toContain("A-1"); expect(text).not.toContain("B-1");
  });
});
