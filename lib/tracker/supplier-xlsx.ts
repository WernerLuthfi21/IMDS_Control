import type { TrackerModel, TrackerPart } from "@/lib/tracker/shared-master";

/**
 * The supplier part list as the legacy Tracker's "Export Excel" writes it (private/imds-tracker.html,
 * exportSupplierXlsx): title row, count row, blank row, the same 12 headers, the same order and column widths,
 * sheet "Part list", file IMDS_<supplier>_<date>.xlsx. Values are plain text and numbers as in the original.
 */
export const SUPPLIER_XLSX_HEAD = ["NO.", "MODEL", "PART NO.", "PART NAME", "PART STATUS", "STATUS GROUP", "TARGET DATE", "SUPPLIER PLAN DATE", "ID / VER", "STATUS DATE", "COMMENT", "SUPPLIER PLANNED SUBMISSION DATE (FILL IN)"];
const WIDTHS = [6, 12, 22, 34, 18, 16, 13, 16, 16, 14, 28, 32];
const ORDER: Record<string, number> = { rejected: 0, missing: 1, process: 2, review: 3, complete: 4 };
const GROUP: Record<string, string> = { missing: "NOT SUBMITTED", rejected: "REJECTED", process: "TMMIN WORKING", complete: "ACCEPTED", review: "CHECK" };
const iso = (d: Date | null) => (d ? new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : "");
const cell = (v: unknown) => (v == null ? "" : String(v).trim());

export function supplierXlsxRows(supplier: string, parts: readonly TrackerPart[], models: readonly TrackerModel[], now = new Date()) {
  const label = (k: string) => models.find((m) => m.key === k)?.label || k;
  const recs = parts.filter((p) => p.company === supplier).slice()
    .sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || String(a.partNo).localeCompare(String(b.partNo)));
  const rows = recs.map((r, i) => [i + 1, label(r.model), r.partNo, r.partName || "", r.statusRaw || "", GROUP[r.status] || "", iso(r.targetDate), r.promiseDate || "",
    cell(r.source.md_id_version), cell(r.source.md_status_update_date), cell(r.source.comment), ""]);
  return { title: supplier + (recs[0]?.vendorCode ? " (" + recs[0].vendorCode + ")" : ""), sub: recs.length + " part(s) · generated " + iso(now), rows, count: recs.length,
    fileName: `IMDS_${supplier.replace(/[^a-z0-9]+/gi, "_")}_${iso(now)}.xlsx` };
}

export async function supplierXlsx(supplier: string, parts: readonly TrackerPart[], models: readonly TrackerModel[], now = new Date()) {
  const data = supplierXlsxRows(supplier, parts, models, now);
  const { Workbook } = await import("exceljs");
  const wb = new Workbook();
  const ws = wb.addWorksheet("Part list");
  ws.addRow([data.title]); ws.addRow([data.sub]); ws.addRow([]); ws.addRow(SUPPLIER_XLSX_HEAD);
  data.rows.forEach((r) => ws.addRow(r));
  WIDTHS.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const buf = await wb.xlsx.writeBuffer();
  return { blob: new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), name: data.fileName, count: data.count };
}
