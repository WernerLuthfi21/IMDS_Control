import { describe, expect, it } from "vitest";
import { lastWaBySupplier, maskRecipient, sanitizeWaLog } from "@/lib/followup/whatsapp-log";

// FIXTURE values only.
describe("WhatsApp blast log", () => {
  it("never stores a full phone number", () => {
    expect(maskRecipient("6281234567890")).toBe("+62812•••890");
    expect(maskRecipient("Rina · +62812•••890")).toBe("Rina · +62812•••890");
    const row = sanitizeWaLog({ status: "wa_sent", supplierName: "PT FIXTURE", recipient: "+62 812 3456 7890", partCount: "3", message: "Halo" });
    expect(row).toMatchObject({ status: "WA_SENT", recipient_email: "whatsapp:+62812•••890", part_count: 3, supplier_name: "PT FIXTURE" });
  });
  it("refuses unknown statuses and a missing supplier", () => {
    expect(sanitizeWaLog({ status: "SENT", supplierName: "X" })).toMatch(/Unknown/);
    expect(sanitizeWaLog({ status: "WA_OPENED" })).toMatch(/Supplier/);
    expect(sanitizeWaLog(null)).toMatch(/Unknown/);
  });
  it("keeps the latest action and the latest confirmed send per supplier", () => {
    const last = lastWaBySupplier([
      { supplier_name: "A", status: "WA_OPENED", created_at: "2026-11-29T03:00:00Z" },
      { supplier_name: "A", status: "WA_SENT", sent_at: "2026-11-27T03:00:00Z" },
      { supplier_name: "B", status: "WA_SKIPPED", created_at: "2026-11-20T03:00:00Z" },
    ]);
    expect(last.A).toEqual({ at: "2026-11-29T03:00:00Z", status: "WA_OPENED", sentAt: "2026-11-27T03:00:00Z" });
    expect(last.B.status).toBe("WA_SKIPPED");
  });
});
