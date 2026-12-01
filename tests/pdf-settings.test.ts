import { describe, expect, it } from "vitest";
import { progressOf, sanitizePdfSettings } from "@/lib/followup/pdf-settings";
import { sanitizeConfig } from "@/lib/followup/center";

describe("team PDF settings", () => {
  it("keep only known model flags, labels, colours, the progress rule and PDF options", () => {
    const s = sanitizePdfSettings({ models: { "737D": { pdf: true, dash: true, label: " 737D ", color: "#112233", deadline: "2026-11-25" }, "999X": { pdf: false, color: "red" }, "": { pdf: false } },
      working: true, opts: { supplierSort: "pastdue", limit: "all", modelSort: "bogus" }, at: "2026-12-01T07:00:00Z", by: "werner" });
    expect(s).toEqual({ models: { "737D": { pdf: true, dash: true, label: "737D", color: "#112233" }, "999X": { pdf: false } }, working: true, opts: { supplierSort: "pastdue", limit: "all" }, at: "2026-12-01T07:00:00Z", by: "werner" });
  });
  it("survive the follow-up config round trip (other config untouched)", () => {
    const cfg = sanitizeConfig({ pdfSettings: { models: { M: { pdf: false } }, working: true } });
    expect(cfg.pdfSettings.models).toEqual({ M: { pdf: false } }); expect(cfg.pdfSettings.working).toBe(true);
    expect(sanitizeConfig({}).pdfSettings).toEqual({ models: {}, working: false, opts: {}, at: "", by: "" });
  });
  it("progress %: Accepted only, or Accepted + TMMIN Working", () => {
    expect(progressOf({ complete: 1, process: 1, total: 4 }, false)).toBe(25);
    expect(progressOf({ complete: 1, process: 1, total: 4 }, true)).toBe(50);
    expect(progressOf({ complete: 0, total: 0 }, true)).toBe(0);
  });
});
