// Check every number / e-mail before it goes into a send list. Indonesian numbers are the default: "0812…" and
// "62812…" are fine; "812…" (the leading 0 lost in Excel) and "620812…" are fixed and shown as fixed; anything that
// could be read two ways ("+812…": Indonesian without 62, or a foreign code?), a landline, or a wrong length is put
// in front of a person ("check") and is not sent until confirmed or corrected. Pure functions, unit-tested.

export type CheckState = "ok" | "fixed" | "check" | "bad";
export type Checked = { address: string; state: CheckState; note: string };

// Indonesian mobile prefixes after 62 / 0: 811-819, 821-823, 828, 831-833, 838, 851-859, 877-878, 881-889, 895-899.
const ID_MOBILE = /^8(1[1-9]|2[1-38]|3[1-38]|5[1-9]|7[78]|8[1-9]|9[5-9])\d{6,9}$/;
const CODES: Record<string, string> = {
  "1": "USA / Canada", "7": "Russia", "33": "France", "39": "Italy", "44": "UK", "49": "Germany", "60": "Malaysia",
  "61": "Australia", "63": "Philippines", "65": "Singapore", "66": "Thailand", "81": "Japan", "82": "South Korea",
  "84": "Vietnam", "86": "China", "852": "Hong Kong", "886": "Taiwan", "91": "India", "971": "UAE",
};
const country = (d: string) => CODES[d.slice(0, 3)] ? d.slice(0, 3) : CODES[d.slice(0, 2)] ? d.slice(0, 2) : CODES[d.slice(0, 1)] ? d.slice(0, 1) : "";
const show = (d: string) => "+" + d;

/** One phone number as typed → the number to send to (62…, digits only) and what was done / what to check. */
export function checkPhone(raw: string): Checked {
  const typed = String(raw || "").trim();
  let plus = /^\s*(\+|00)/.test(typed);
  let d = typed.replace(/\D/g, "");
  if (typed.trim().startsWith("00")) d = d.slice(2);
  if (!d) return { address: "", state: "bad", note: "no digits" };
  if (d.length < 8 || d.length > 15) return { address: "", state: "bad", note: `${d.length} digits: too ${d.length < 8 ? "short" : "long"} for a phone number` };
  let state: CheckState = "ok", note = "";
  if (d.startsWith("0")) { d = "62" + d.replace(/^0+/, ""); plus = true; }
  else if (d.startsWith("620")) { d = "62" + d.slice(3).replace(/^0+/, ""); state = "fixed"; note = `extra 0 after 62 removed (was ${typed})`; }
  else if (d.startsWith("8") && ID_MOBILE.test(d)) {
    if (!plus) { d = "62" + d; state = "fixed"; note = `62 added: the leading 0 was missing (was ${typed})`; }
    else {
      const c = country(d);
      return { address: "62" + d, state: "check", note: `written as ${typed}: read as Indonesian +62 ${d.slice(0, 3)}…${c ? ` (or a ${CODES[c]} number?)` : ""} — confirm or correct` };
    }
  }
  if (d.startsWith("62")) {
    const rest = d.slice(2);
    if (!rest.startsWith("8")) return { address: d, state: "check", note: `landline (+62 ${rest.slice(0, rest.startsWith("21") || rest.startsWith("31") ? 2 : 3)} …): usually no WhatsApp — confirm or use a mobile number` };
    if (!ID_MOBILE.test(rest)) return { address: d, state: "check", note: `${d.length} digits: an Indonesian mobile is +62 8… with 10–13 digits after 62 — check the number` };
    return { address: d, state, note };
  }
  if (!plus) return { address: d, state: "check", note: `no country code and not an Indonesian mobile (${typed}) — add +code or correct` };
  const c = country(d);
  return { address: d, state: "ok", note: c ? `foreign number (${CODES[c]})` : "foreign number" };
}

const EMAIL = /^[^@\s;,<>()]+@[^@\s;,<>()]+\.[a-z]{2,}$/i;
/** One e-mail as typed → cleaned address (lowercase, no mailto:, no trailing dot / brackets) or "bad". */
export function checkEmail(raw: string): Checked {
  const typed = String(raw || "").trim();
  const e = typed.replace(/^mailto:/i, "").replace(/^[<("'\s]+|[>)"'\s.,;:]+$/g, "").toLowerCase();
  if (!EMAIL.test(e)) return { address: "", state: "bad", note: `not an e-mail address (${typed || "empty"})` };
  if (/\.(con|cmo|co\.idd|coid)$/.test(e) || /@(gmial|gamil|gmai|yaho)\./.test(e)) return { address: e, state: "check", note: "domain looks mistyped — check" };
  return { address: e, state: e === typed ? "ok" : "fixed", note: e === typed ? "" : `cleaned (was ${typed})` };
}

export const checkAddress = (channel: "email" | "whatsapp" | string, raw: string): Checked => channel === "email" ? checkEmail(raw) : checkPhone(raw);
export const showPhone = show;
