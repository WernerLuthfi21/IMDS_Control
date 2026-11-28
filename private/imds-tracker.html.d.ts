import type { jsPDF } from "jspdf";
export function createReports(context: import("../lib/tracker/pdf-export").ReportContext): {
  executive(): jsPDF|undefined;
  supplier(name:string): jsPDF|undefined;
};
