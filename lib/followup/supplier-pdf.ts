// The supplier PDF attached by the server (Automate, Compose without a browser copy) is drawn by the SAME renderer as
// the Tracker's "Supplier PDF" button (lib/tracker/pdf-export.ts → the approved Tracker report code), so a supplier
// always receives the same layout. Only if that renderer cannot run (e.g. in unit tests) does the plain text report
// stand in, and then without spreadsheet error codes or formulas.
import { buildSupplierReportPdf } from "@/lib/imds-master/report-pdf";
import { buildModelRegistry, buildTrackerDataset, trackerCell, type MasterRow, type ModelPreferences, type TrackerDueDates } from "@/lib/tracker/shared-master";

type Due = { models?: Record<string, string>; suppliers?: Record<string, string> };
export type SupplierPdf = { name: string; bytes: Buffer; layout: "tracker" | "plain" };

/** Runs `fn` with the process clock in Jakarta time, so dates printed on the PDF match what the team sees. */
function inJakarta<T>(fn: () => T): T {
  const before = process.env.TZ;
  process.env.TZ = "Asia/Jakarta";
  try { return fn(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
}

/** The file name the Tracker button uses: IMDS_<SUPPLIER>.pdf */
export const supplierPdfName = (supplier: string) => "IMDS_" + supplier.replace(/[^a-z0-9]+/gi, "_") + ".pdf";

export type PdfTeamSettings = { models?: ModelPreferences; working?: boolean; opts?: Record<string, string> };
export async function supplierPdf(supplier: string, code: string, allRows: readonly MasterRow[], due: Due, now = new Date(),
  fallbackParts?: Parameters<typeof buildSupplierReportPdf>[2], settings: PdfTeamSettings = {}): Promise<SupplierPdf> {
  const rows = allRows.filter((r) => trackerCell(r.company_name).toUpperCase() === supplier.trim().toUpperCase());
  try {
    const { trackerPdf } = await import("@/lib/tracker/pdf-export");
    const bytes = inJakarta(() => {
      const dataset = buildTrackerDataset(rows, now);
      const dueDates: TrackerDueDates = { models: due.models || {}, suppliers: due.suppliers || {}, version: 0 };
      const models = buildModelRegistry(dataset.active, settings.models || {}, dueDates, now);
      const pic = rows.map((r) => trackerCell(r.main_pic_email)).find((e) => e && e !== "0") || "";
      const { doc } = trackerPdf({ models, due: dueDates, refreshedAt: now.toISOString(), contacts: [{ company: supplier, pic, cc: "", spv: "", note: "" }], fixture: false, working: settings.working === true, opts: settings.opts }, supplier);
      return Buffer.from(doc.output("arraybuffer"));
    });
    if (bytes.length > 100 && bytes.subarray(0, 4).toString("latin1") === "%PDF") return { name: supplierPdfName(supplier), bytes, layout: "tracker" };
  } catch { /* renderer not available here: plain report below */ }
  const parts = (fallbackParts || rows).map((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, typeof v === "string" ? trackerCell(v).replace(/^\{.*\}$/, "") || null : v])));
  return { name: supplierPdfName(supplier), bytes: buildSupplierReportPdf(supplier, code, parts as never), layout: "plain" };
}

/**
 * The Tracker's "Executive summary PDF", drawn NOW on the server from the live shared master (same renderer as the
 * button), so a summary e-mail never carries yesterday's numbers. `prefs` = the Tracker's model settings (which models
 * are in the PDF, labels, colours) saved with the last browser copy. null when the renderer cannot run here.
 */
export async function executiveSummaryPdf(allRows: readonly MasterRow[], due: Due, settings: PdfTeamSettings = {}, now = new Date()): Promise<Buffer | null> {
  try {
    const { trackerPdf } = await import("@/lib/tracker/pdf-export");
    const bytes = inJakarta(() => {
      const dataset = buildTrackerDataset(allRows, now);
      const dueDates: TrackerDueDates = { models: due.models || {}, suppliers: due.suppliers || {}, version: Object.keys(due.models || {}).length || Object.keys(due.suppliers || {}).length ? 1 : 0 };
      const models = buildModelRegistry(dataset.active, settings.models || {}, dueDates, now);
      const { doc } = trackerPdf({ models, due: dueDates, refreshedAt: now.toISOString(), contacts: [], fixture: false, working: settings.working === true, opts: settings.opts });
      return Buffer.from(doc.output("arraybuffer"));
    });
    return bytes.length > 100 && bytes.subarray(0, 4).toString("latin1") === "%PDF" ? bytes : null;
  } catch { return null; }
}
