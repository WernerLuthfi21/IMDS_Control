import { describe, expect, it, vi } from "vitest";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

// Compile the Tracker's own report code exactly like the Next loader does, so the real renderer runs in this test.
vi.mock("@/private/imds-tracker.html", async () => {
  const loader = createRequire(import.meta.url)("../scripts/tracker-report-loader.cjs");
  const dir = mkdtempSync(join(tmpdir(), "rep-")), file = join(dir, "reports.mjs");
  writeFileSync(file, loader(readFileSync("private/imds-tracker.html", "utf8")));
  return import(/* @vite-ignore */ file);
});

describe("executive summary PDF is drawn from the live master at send time", () => {
  it("renders with the Tracker's own layout and today's numbers", async () => {
    const { executiveSummaryPdf } = await import("@/lib/followup/supplier-pdf");
    const rows = [
      { id: "1", company_name: "PT SYNTHETIC SEALS", vendor_code: "S100", project: "737D", part_no: "SYN-0001", part_name: "SEAL", imds_status: "Rejected" },
      { id: "2", company_name: "PT SYNTHETIC STEEL", vendor_code: "S200", project: "Missing", part_no: "SYN-0002", part_name: "BOLT", imds_status: "" },
      { id: "3", company_name: "PT SYNTHETIC STEEL", vendor_code: "S200", project: "Missing", part_no: "SYN-0003", part_name: "NUT", imds_status: "Approved" },
    ];
    const pdf = await executiveSummaryPdf(rows, { models: { "737D": "2026-11-25" }, suppliers: {} }, {}, new Date("2026-12-01T02:00:00Z"));
    expect(pdf).not.toBeNull();
    const text = pdf!.toString("latin1");
    expect(text.startsWith("%PDF")).toBe(true);
    expect(text).toContain("IMDS SUPPLIER SUBMISSION REPORT");
    expect(text).toContain("PT SYNTHETIC STEEL");
  });
  it("leaves out models switched off for the PDF in the Tracker", async () => {
    const { executiveSummaryPdf } = await import("@/lib/followup/supplier-pdf");
    const rows = [
      { id: "1", company_name: "PT ONLY A", project: "737D", part_no: "A-1", imds_status: "" },
      { id: "2", company_name: "PT ONLY B", project: "999X", part_no: "B-1", imds_status: "" },
    ];
    const text = (await executiveSummaryPdf(rows, { models: {}, suppliers: {} }, { models: { "999X": { pdf: false } } }, new Date("2026-12-01T02:00:00Z")))!.toString("latin1");
    expect(text).toContain("PT ONLY A"); expect(text).not.toContain("PT ONLY B");
  });
  it("progress % follows the team rule: Accepted only, or Accepted + TMMIN Working", async () => {
    const { executiveSummaryPdf } = await import("@/lib/followup/supplier-pdf");
    const rows = [
      { id: "1", company_name: "PT RULE", project: "737D", part_no: "R-1", imds_status: "Accepted" },
      { id: "2", company_name: "PT RULE", project: "737D", part_no: "R-2", imds_status: "Working" },
      { id: "3", company_name: "PT RULE", project: "737D", part_no: "R-3", imds_status: "" },
      { id: "4", company_name: "PT RULE", project: "737D", part_no: "R-4", imds_status: "" },
    ];
    const at = new Date("2026-12-01T02:00:00Z"), due = { models: {}, suppliers: {} };
    const only = (await executiveSummaryPdf(rows, due, { working: false }, at))!.toString("latin1");
    const both = (await executiveSummaryPdf(rows, due, { working: true }, at))!.toString("latin1");
    expect(only).toMatch(/\(25%\)/); expect(only).not.toMatch(/\(50%\)/);
    expect(both).toMatch(/\(50%\)/);
  });

  it("the recap automation attaches the live drawing, not the stale browser copy", async () => {
    const { buildEmails } = await import("@/lib/followup/scheduled-run");
    const { sanitizeAutomation } = await import("@/lib/followup/schedule");
    const { sanitizeConfig } = await import("@/lib/followup/center");
    const { sanitizeLibrary, EXEC_SUMMARY_ID } = await import("@/lib/followup/library");
    const stale = Buffer.from("%PDF-1.3 OLD COPY " + "x".repeat(300)).toString("base64");
    const rows = [{ id: "1", company_name: "PT SYNTHETIC SEALS", vendor_code: "S100", project: "Missing", part_no: "SYN-0001", part_name: "SEAL", imds_status: "", main_pic_email: "pic@seals.example.invalid" }];
    const ctx = { cfg: sanitizeConfig({}), dir: { suppliers: [] } as never, due: { models: {}, suppliers: {} }, rows,
      lib: sanitizeLibrary({ files: [{ id: EXEC_SUMMARY_ID, name: "IMDS_Supplier_Submission_Summary.pdf", contentType: "application/pdf", base64: stale, at: "2026-11-30T00:25:00Z" }] }) };
    const b = await buildEmails(ctx as never, sanitizeAutomation({ kind: "recap" }), { now: new Date("2026-12-01T02:00:00Z") });
    expect(b.out[0].plan.info).toMatch(/live master/);
    const [f] = await b.out[0].files();
    expect(f.contentBytes).not.toBe(stale);
    expect(Buffer.from(f.contentBytes, "base64").toString("latin1")).toContain("PT SYNTHETIC SEALS");
  });
});
