// Compile the two approved report renderers from the standalone Tracker as a
// client module. These ranges are static source, with no runtime HTML or eval.
module.exports = function trackerReportLoader(html) {
  function section(start, end) {
    const a = html.indexOf(start), b = html.indexOf(end,a+start.length);
    if(a < 0 || b < 0) throw new Error("Tracker report source changed: "+start);
    return html.slice(a,b);
  }
  return `
    export function createReports(context) {
      const {D,M,SRC,STATUS,aggregate,dateLong,datePretty,daysFor,dueFor,getPromiseDate,getPromiseISO,OPEN,store,supplierDueISO,jspdf} = context;
      const toast = message => { throw new Error(message); };
      const savePDF = doc => doc;
      ${section("const LOGO_DATA=", "async function getDownloads()")}
      ${section("const PDF_OPT_KEY=", "const ACTIONS=").replaceAll("!window.jspdf||!window.jspdf.jsPDF", "!jspdf.jsPDF")}
      return { executive: () => generateSummaryPDF({ returnDoc:true }), supplier: name => generateSupplierPDF(name,{returnDoc:true}) };
    }`;
};
