"use client";

import { forwardRef, useId, useImperativeHandle, useRef, useState, type FormEvent } from "react";
import {
  MANUAL_STATUSES,
  RESOLVE_STATUSES,
  validate,
  type Action,
  type Options,
} from "@/lib/imds-master/part-log";
import {
  type TrackerModel,
  type TrackerPart,
} from "@/lib/tracker/shared-master";
import type { MasterContact } from "./use-shared-master";

const labels: Record<Action, string> = {
  "to-check": "Move to Check",
  "stop-run": "Stop run",
  "set-target": "Set target date",
  reassign: "Move supplier or model",
  renumber: "Change part number",
  resolve: "Return to Tracker",
  restore: "Restore part",
  "set-status": "Set status",
  "follow-workbook": "Follow the workbook again",
};
const reasons = [
  "Supplier says this part is not theirs",
  "Wrong model",
  "Duplicate / unclear part number",
  "Other",
];

type Props = {
  selected: TrackerPart[];
  actions: Action[];
  models: TrackerModel[];
  parts: TrackerPart[];
  contacts: MasterContact[];
  onSaved: () => void;
  /** Hide the row of action buttons (the drawer shows its own bulk bar). */
  hideButtons?: boolean;
};

export type PartActionsHandle = { open: (action: Action, parts: TrackerPart[]) => void };

export const TrackerPartActions = forwardRef<PartActionsHandle, Props>(function TrackerPartActions({
  selected: chosen,
  hideButtons,
  actions,
  models,
  parts,
  contacts,
  onSaved,
}, ref) {
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const titleId=useId();
  const companiesId=useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [override, setOverride] = useState<TrackerPart[] | null>(null);
  const selected = override ?? chosen;
  // Row menus open one action for given parts without changing the selection.
  useImperativeHandle(ref, () => ({
    open(next, list) {
      setOverride(list);
      setMessage("");
      setAction(next);
      dialog.current?.showModal();
    },
  }), []);
  const subject =
    selected.length === 1 ? selected[0].partNo : selected.length + " parts";
  const ids = [...new Set(selected.flatMap((p) => p.sourceIds))];
  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || pending.current) return;
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();
    const options: Options = {};
    if (action === "to-check")
      options.reason = [value("why"), value("reason")]
        .filter(Boolean)
        .join(" · ");
    else if (form.has("reason")) options.reason = value("reason");
    if (action === "set-target") options.date = value("date") || null;
    if (action === "renumber") {
      options.partNo = value("partNo");
      options.partName = value("partName");
    }
    if (action === "resolve" || action === "set-status") options.status = value("status");
    if (action === "resolve" || action === "reassign") {
      const company = value("company");
      if (company && selected.some((p) => p.company !== company)) {
        const known = parts.find((p) => p.company === company && p.vendorCode);
        options.company = company;
        options.vendorCode = known?.vendorCode || "";
        options.email = String(
          known?.source.main_pic_email ||
            contacts.find(
              (c) => c.company.toUpperCase() === company.toUpperCase(),
            )?.pic ||
            "",
        );
      }
      if (value("model")) options.model = value("model");
    }
    const invalid = validate(action, ids, options);
    if (invalid) {
      setMessage(invalid);
      return;
    }
    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/imds-master/part-ops", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ids, ...options }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          data.error || "The shared master could not be updated.",
        );
      dialog.current?.close();
      setMessage("Changes saved to the shared master.");
      onSaved();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "The update could not be confirmed. Refresh the Tracker before retrying.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      {!hideButtons && <div className="trk-row" aria-label="Part actions">
        {actions.map((item) => (
          <button
            type="button"
            className="btn"
            key={item}
            disabled={
              !ids.length || busy || (item === "renumber" && ids.length !== 1)
            }
            onClick={() => {
              setMessage("");
              setAction(item);
              dialog.current?.showModal();
            }}
          >
            {labels[item]}
          </button>
        ))}
      </div>}
      {!action && message && <p role="status">{message}</p>}
      <dialog
        ref={dialog}
        className="trk-action-dialog"
        aria-labelledby={titleId}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => { setAction(null); setOverride(null); }}
      >
        {action && (
          <form key={action} onSubmit={apply}>
            <h2 id={titleId}>
              {labels[action]} · {subject}
            </h2>
            {action === "to-check" && (
              <label>
                Why
                <select name="why">
                  {reasons.map((reason) => (
                    <option key={reason}>{reason}</option>
                  ))}
                </select>
              </label>
            )}
            {action === "set-target" && (
              <label>
                Target date
                <input
                  name="date"
                  type="date"
                  defaultValue={
                    selected.length === 1
                      ? String(selected[0].source.submission_plan ?? "").slice(
                          0,
                          10,
                        )
                      : ""
                  }
                />
              </label>
            )}
            {(action === "resolve" || action === "reassign") && (
              <>
                <label>
                  Correct supplier
                  <input
                    name="company"
                    list={companiesId}
                    placeholder={selected[0]?.company}
                  />
                </label>
                <datalist id={companiesId}>
                  {[...new Set(parts.map((p) => p.company))].map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
                <label>
                  Correct model
                  <select name="model">
                    <option value="">Keep the model</option>
                    {models
                      .filter((m) => m.key !== "__UNASSIGNED__")
                      .map((m) => (
                        <option key={m.key} value={m.key}>
                          {m.label}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            )}
            {action === "resolve" && (
              <label>
                Status
                <select name="status"><option value="">Use previous status</option>
                  {RESOLVE_STATUSES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
            )}
            {action === "set-status" && (
              <label>
                Status
                <select name="status" required defaultValue="">
                  <option value="" disabled>Choose a status</option>
                  {MANUAL_STATUSES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
            )}
            {action === "follow-workbook" && (
              <p>The status of these parts follows the workbook again from the next import. Nothing else changes.</p>
            )}
            {action === "renumber" && (
              <>
                <label>
                  New part number
                  <input
                    name="partNo"
                    required
                    maxLength={40}
                    defaultValue={selected[0]?.partNo}
                  />
                </label>
                <label>
                  Part name
                  <input name="partName" defaultValue={selected[0]?.partName} />
                </label>
              </>
            )}
            {action !== "set-target" && action !== "follow-workbook" && (
              <label>
                {action === "stop-run" ? "Reason" : "Note (optional)"}
                <textarea
                  name="reason"
                  required={action === "stop-run"}
                  maxLength={400}
                />
              </label>
            )}
            {message && <p role="alert">{message}</p>}
            <div className="trk-row">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => dialog.current?.close()}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Saving…" : labels[action]}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
});
