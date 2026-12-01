"use client";

import { useRef, useState, type FormEvent } from "react";
import {
  STRATA,
  COMPANY_INFO,
  PERSON_TITLES,
  type DirEntry,
  type DirPerson,
} from "@/lib/followup/directory";

const titles = PERSON_TITLES;
type Props = { entry: DirEntry; save: (entry: DirEntry) => Promise<void> };

export function DirectoryEditor({ entry, save }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [extra, setExtra] = useState<DirPerson[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget),
      f = { ...entry.f },
      m = { ...entry.m };
    for (const [key, raw] of data) {
      const value = String(raw).trim();
      if (value === (entry.f?.[key] || "")) continue;
      if (value) f[key] = value;
      else delete f[key];
      m[key] = 1;
    }
    const wa = data.has("wa_added");
    if (wa !== Boolean(entry.f?.wa_added)) {
      if (wa) f.wa_added = "1";
      else delete f.wa_added;
      m.wa_added = 1;
    }
    if (JSON.stringify(extra) !== JSON.stringify(entry.x ?? [])) m.x = 1;
    setBusy(true);
    setError("");
    try {
      await save({
        ...entry,
        f,
        m,
        x: extra,
        at: new Date().toISOString(),
      } as DirEntry);
      setSaved(true);
      dialog.current?.close();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not save the contact details.",
      );
    } finally {
      setBusy(false);
    }
  }
  function editExtra(i: number, key: keyof DirPerson, value: string) {
    setExtra((list) =>
      list.map((row, n) => (n === i ? { ...row, [key]: value } : row)),
    );
  }
  return (
    <>
      <button
        type="button"
        className="btn"
        onClick={() => {
          setExtra((entry.x ?? []).map((person) => ({ ...person })));
          setError("");
          setSaved(false);
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        Edit contact details
      </button>
      {saved && <p role="status">Contact details saved.</p>}
      <dialog
        ref={dialog}
        className="trk-supplier-dialog"
        aria-labelledby="trk-directory-editor"
        onClose={() => setOpen(false)}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        {open && (
          <form onSubmit={submit}>
            <h2 id="trk-directory-editor">{entry.name} · Contact details</h2>
            <label>
              PUD buyer
              <input name="buyer" defaultValue={entry.f?.buyer} />
            </label>
            <fieldset>
              <legend>Company</legend>
              {COMPANY_INFO.map(([k, label]) => (
                <label key={k}>
                  {label}
                  <input name={k} defaultValue={entry.f?.[k]} />
                </label>
              ))}
            </fieldset>
            {Object.values(STRATA)
              .flat()
              .map((person) => (
                <fieldset key={person}>
                  <legend>{titles[person]}</legend>
                  {["name", "position", "email", "phone"]
                    .filter((k) => k !== "position" || person.startsWith("pic"))
                    .map((k) => (
                      <label key={k}>
                        {k[0].toUpperCase() + k.slice(1)}
                        <input
                          name={person + "_" + k}
                          defaultValue={entry.f?.[person + "_" + k]}
                        />
                      </label>
                    ))}
                </fieldset>
              ))}
            <label>
              Additional PIC emails
              <input name="pic_extra" defaultValue={entry.f?.pic_extra} />
            </label>
            <fieldset>
              <legend>Additional contacts</legend>
              {extra.map((p, i) => (
                <fieldset key={i}>
                  <legend>Contact {i + 1}</legend>
                  {(["name", "position", "email", "phone"] as const).map(
                    (k) => (
                      <label key={k}>
                        {k}
                        <input
                          value={p[k] ?? ""}
                          onChange={(e) => editExtra(i, k, e.target.value)}
                        />
                      </label>
                    ),
                  )}
                  <label>
                    Use
                    <select
                      value={p.role || "cc"}
                      onChange={(e) => editExtra(i, "role", e.target.value)}
                    >
                      <option value="cc">Always CC</option>
                      <option value="to">To (with the PIC)</option>
                      <option value="none">Not mailed (info only)</option>
                    </select>
                  </label>
                  <button
                    className="btn"
                    type="button"
                    onClick={() =>
                      setExtra((list) => list.filter((_, n) => n !== i))
                    }
                  >
                    Remove contact
                  </button>
                </fieldset>
              ))}
              <button
                className="btn"
                type="button"
                onClick={() => setExtra((list) => [...list, { role: "cc" }])}
              >
                Add contact
              </button>
            </fieldset>
            <fieldset>
              <legend>WhatsApp community</legend>
              <label>
                <input
                  type="checkbox"
                  name="wa_added"
                  value="1"
                  defaultChecked={Boolean(entry.f?.wa_added)}
                />{" "}
                Added to the IMDS WhatsApp community
              </label>
              <label>
                Members
                <input name="wa_members" defaultValue={entry.f?.wa_members} />
              </label>
            </fieldset>
            {error && <p role="alert">{error}</p>}
            <div className="trk-row">
              <button
                className="btn"
                type="button"
                disabled={busy}
                onClick={() => dialog.current?.close()}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Saving…" : "Save contact details"}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
