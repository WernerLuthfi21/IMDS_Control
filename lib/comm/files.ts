import { createHash } from "node:crypto";

/** Server-side file checks: the content decides the type, not the name or the browser's claim. */
const MAX = 10 * 1024 * 1024;
export function sniff(bytes: Uint8Array): string | null {
  const b = Buffer.from(bytes.subarray(0, 8));
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (b[0] === 0x89 && b.subarray(1, 4).toString("latin1") === "PNG") return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  return null;
}
export function checkFile(name: string, bytes: Uint8Array): { ok: true; mime: string; sha256: string; size: number } | { ok: false; error: string } {
  if (!bytes.length) return { ok: false, error: "The file is empty." };
  if (bytes.length > MAX) return { ok: false, error: "Files may be at most 10 MB." };
  const mime = sniff(bytes);
  if (!mime) return { ok: false, error: "Only PDF, PNG, JPEG and XLSX files are accepted (checked by content)." };
  if (mime.includes("spreadsheet") && !/\.xlsx$/i.test(name)) return { ok: false, error: "A ZIP-based file must be an .xlsx workbook." };
  return { ok: true, mime, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
}
