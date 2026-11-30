"use client";
// "Fill in the fields": every {field} the message uses, how many recipients already have it from the database, and a
// box to type what goes there — for the ones without it, or the same text for everyone.
import { PLACEHOLDERS, type Scope } from "@/lib/outreach/templates";
import type { FieldFill, Recipient } from "@/lib/outreach/precheck";

const SKIP = new Set(["name", "email", "phone"]);
/** Free text that is the same for everyone (the message itself): a text box, "same for everyone" by default. */
const LONG = new Set(["message", "pesan"]);

export function FieldsBox({ scope, used, recipients, fills, onChange }: { scope: Scope; used: string[]; recipients: Recipient[]; fills: FieldFill; onChange: (f: FieldFill) => void }) {
  const keys = used.filter((k) => !SKIP.has(k));
  if (!keys.length) return null;
  const label = (k: string) => PLACEHOLDERS[scope].find((p) => p.key === k)?.label || k;
  const sample = (k: string) => PLACEHOLDERS[scope].find((p) => p.key === k)?.sample || "";
  const set = (k: string, v: Partial<{ text: string; all: boolean }>) => onChange({ ...fills, [k]: { text: fills[k]?.text ?? "", all: fills[k]?.all ?? false, ...v } });
  return <div className="ob-fields" role="group" aria-label="Fill in the fields">
    <b>Fill in the fields</b>
    <p className="ob-hint">Values come from the database per recipient. Type text to fill the gaps, or tick “same for everyone”.</p>
    <ul>{keys.map((k) => {
      const have = recipients.filter((r) => String(r.values?.[k] ?? "").trim()).length, n = recipients.length, f = fills[k] || { text: "", all: false };
      const state = f.all && f.text.trim() ? "Same text for everyone" : !n ? "No recipients yet" : have === n ? `From the database · all ${n}` : `From the database · ${have} of ${n}` + (f.text.trim() ? ` · ${n - have} get your text` : ` · ${n - have} missing`);
      const ok = (f.all && f.text.trim()) || (n > 0 && (have === n || f.text.trim()));
      return <li key={k} className={ok ? "ok" : n ? "gap" : ""}>
        <span className="ob-fields-k"><code>{"{" + k + "}"}</code><small>{label(k)}</small></span>
        <span className="ob-fields-v">
          {LONG.has(k) ? <textarea className="textarea-field" rows={3} aria-label={`Text for {${k}}`} value={f.text} placeholder={`e.g. ${sample(k)}`} onChange={(e) => set(k, { text: e.target.value, all: true })}/>
            : <input className="field" aria-label={`Text for {${k}}`} value={f.text} placeholder={f.all ? `e.g. ${sample(k)}` : have === n && n ? "(optional) override" : `When missing, e.g. ${sample(k)}`} onChange={(e) => set(k, { text: e.target.value })}/>}
          {!LONG.has(k) && <label className="ob-checks"><input type="checkbox" checked={f.all} onChange={(e) => set(k, { all: e.target.checked })}/> Same for everyone</label>}
          <small className={ok ? "ob-ok" : "ob-warn"}>{state}</small>
        </span>
      </li>;
    })}</ul>
  </div>;
}
