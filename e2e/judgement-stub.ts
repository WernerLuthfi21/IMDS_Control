import type { BrowserContext } from "@playwright/test";
// SYNTHETIC candidates for /judgement/fixture: same shape as /api/judgement/bulk preview, no rules engine or database.
export async function stubJudgement(context: BrowserContext) {
  await context.route("**/api/judgement/**", async (route) => {
    const url = route.request().url();
    if (url.endsWith("/api/judgement/bulk") && route.request().method() === "POST") {
      const b = route.request().postDataJSON() as { action: string; ids: string[] };
      if (b.action !== "preview") return route.fulfill({ json: { results: [], failed: 0 } });
      const needs = ["ready", "destination", "check", "supplier"] as const;
      return route.fulfill({ json: { candidates: b.ids.map((id, i) => ({ id, sourceRecordKey: "FX-" + id.slice(-4), errorType: "Error Type 3 · Lead in steel", partNo: "FX" + id.slice(-5) + "-KK0", supplierCode: "9001", cas: "7439-92-1", kind: "lead",
        recommendation: { state: i % 4 === 0 ? "OK" : "HOLD", comment: "Lead content below the exemption limit (synthetic).", reason: "Synthetic rule trace" }, procedureText: "Step 1 → Step 2", signature: "sig-" + (i % 4),
        eligible: i % 4 === 0, inPendingQueue: true, card: { need: needs[i % 4], reason: "Synthetic reason for the card", question: null, facts: [["Material", "Steel"], ["Lead", "0.3 %"], ["Destination", i % 2 ? "EU" : "—"]] }, evidence: [] })) } });
    }
    return route.fulfill({ json: {} });
  });
}
