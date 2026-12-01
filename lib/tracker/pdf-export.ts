import { jsPDF } from "jspdf";
import { applyPlugin } from "jspdf-autotable";
import { createReports } from "@/private/imds-tracker.html";
import {
  aggregateSuppliers,
  dateLabel,
  isSupplierAction,
  localDate,
  partStatuses,
  type TrackerModel,
  type TrackerDueDates,
  type TrackerPart,
} from "./shared-master";
import { progressOf } from "@/lib/followup/pdf-settings";
import type { MasterContact } from "@/components/tracker/use-shared-master";

applyPlugin(jsPDF);
type Inputs = {
  models: TrackerModel[];
  due: TrackerDueDates;
  refreshedAt: string;
  contacts: MasterContact[];
  fixture: boolean;
  /** Team rule: progress % also counts TMMIN Working parts. */
  working?: boolean;
  /** Team Reports → PDF options (sort, how many suppliers, model order). */
  opts?: Record<string, string>;
};
function reportContext({
  models,
  due,
  refreshedAt,
  contacts,
  fixture,
  working,
  opts,
}: Inputs) {
  const registry = new Map(
    models.map((m, index) => [
      m.key,
      { ...m, showPdf: m.inPdf, sortOrder: index },
    ]),
  );
  const records = models.flatMap((m) =>
    m.parts.map((p) => ({ ...p, project: p.model })),
  );
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  function read(key: string) {
    try {
      return JSON.parse(localStorage.getItem(key) || "{}") || {};
    } catch {
      return {};
    }
  }
  const promises = read(
    fixture ? "imds-promise-dates-fixture" : "imds-promise-dates",
  );
  const getPromiseISO = (p: TrackerPart) =>
    String(
      p.promiseDate ||
        promises[
          [
            p.company,
            p.model === "__UNASSIGNED__" ? "UNASSIGNED" : p.model,
            p.partNo,
          ]
            .join("|")
            .toUpperCase()
        ] ||
        "",
    );
  const supplierDueISO = (c: string, k: string) =>
    due.suppliers[c.trim().toUpperCase() + "|" + k] || "";
  const dueFor = (c: string, k: string) =>
    localDate(supplierDueISO(c, k)) ?? registry.get(k)?.deadline ?? null;
  function dateLong(d: Date) {
    const n = d.getDate(),
      suffix =
        n >= 11 && n <= 13
          ? "th"
          : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th";
    return (
      n +
      suffix +
      " " +
      d.toLocaleDateString("en-GB", { month: "long" }) +
      " " +
      d.getFullYear()
    );
  }
  const severity = {
    complete: 2,
    process: 1,
    missing: 0,
    rejected: -0.5,
    review: -1,
    stop: -2,
  };
  return {
    jspdf: { jsPDF },
    D: {
      records,
      contacts: new Map(contacts.map((c) => [c.company.toUpperCase(), c])),
    },
    SRC: { fileName: "Shared IMDS Master", lastSync: new Date(refreshedAt) },
    M: {
      get: (k: string) => registry.get(k),
      label: (k: string) => registry.get(k)?.label ?? k,
      pdfKeys: () => models.filter((m) => m.inPdf).map((m) => m.key),
      days: (k: string) => registry.get(k)?.days ?? Infinity,
      rgb: (k: string) =>
        registry
          .get(k)!
          .color.slice(1)
          .match(/../g)!
          .map((v) => parseInt(v, 16)),
      deadline: (k: string) => registry.get(k)?.deadline,
      deadlineLong: (k: string) => dateLong(registry.get(k)!.deadline!),
    },
    STATUS: Object.fromEntries(
      Object.entries(partStatuses).map(([k, s]) => [
        k,
        { ...s, sev: severity[k as keyof typeof severity] },
      ]),
    ),
    aggregate: (rows: TrackerPart[]) =>
      aggregateSuppliers(rows, models).map((s) => ({
        ...s.counts,
        company: s.company,
        open: s.open,
        parts: s.counts.total,
        pct: progressOf(s.counts, working === true),
        pastDue: s.counts.pastDue > 0,
        models: s.models,
      })),
    datePretty: (d: Date | null) => (d ? dateLabel(d) : "—"),
    dateLong,
    supplierDueISO,
    dueFor,
    daysFor: (c: string, k: string) => {
      const d = dueFor(c, k);
      return d
        ? Math.ceil((d.getTime() - today.getTime()) / 86400000)
        : Infinity;
    },
    getPromiseISO,
    getPromiseDate: (p: TrackerPart) => localDate(getPromiseISO(p)),
    OPEN: isSupplierAction,
    // On the server the team's progress rule comes from the shared settings, not from a browser.
    store: { json: (key: string) => (key === "imds-progress-basis" && working !== undefined ? { working } : key === "imds-pdf-opts" && opts ? opts : read(fixture ? key + "-fixture" : key)) },
  };
}
export type ReportContext = ReturnType<typeof reportContext>;
export function trackerPdf(inputs: Inputs, supplier?: string) {
  const reports = createReports(reportContext(inputs));
  const doc = supplier ? reports.supplier(supplier) : reports.executive();
  if (!doc) throw new Error("No parts in the models selected for PDF.");
  return {
    doc,
    name: supplier
      ? "IMDS_" + supplier.replace(/[^a-z0-9]+/gi, "_") + ".pdf"
      : "IMDS_Supplier_Submission_Summary.pdf",
  };
}
