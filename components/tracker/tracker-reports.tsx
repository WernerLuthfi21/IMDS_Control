"use client";

import { useState, useEffect } from "react";
import {
  type TrackerModel,
  type TrackerPart,
  type ModelPreferences,
} from "@/lib/tracker/shared-master";

const reportControls = {
  supplierSort: {
    label: "Priority suppliers sorted by",
    choices: {
      outstanding: "Most Not Submitted parts",
      pastdue: "Past due first",
      nodate: "Most parts without target date",
      progress: "Lowest progress",
      deadline: "Nearest deadline",
      name: "Supplier name A–Z",
    },
  },
  limit: {
    label: "Priority suppliers listed",
    choices: {
      "10": "Top 10",
      "25": "Top 25",
      "50": "Top 50",
      all: "All (adds pages)",
    },
  },
  modelSort: {
    label: "Model pages sorted by",
    choices: {
      name: "Supplier name A–Z",
      outstanding: "Most outstanding",
      progress: "Lowest progress",
    },
  },
} as const;
const defaults = {
  supplierSort: "outstanding",
  limit: "25",
  modelSort: "name",
};
export type UpdateModel = (
  model: string,
  patch: ModelPreferences[string],
) => boolean;

export function ModelDisplay({
  models,
  update,
}: {
  models: TrackerModel[];
  update: UpdateModel;
}) {
  const [message, setMessage] = useState("");
  function change(model: TrackerModel, key: "pdf" | "dash", checked: boolean) {
    const n = models.filter((m) =>
      key === "pdf" ? m.inPdf : m.visible,
    ).length;
    if (!checked && n === 1) {
      setMessage(
        key === "pdf"
          ? "Keep at least one model in the PDF."
          : "Keep at least one model visible in the dashboard.",
      );
      return;
    }
    setMessage(
      update(model.key, { [key]: checked })
        ? ""
        : "Could not save the display preference.",
    );
  }
  return (
    <div className="trk-table-wrap">
      <table className="trk-table">
        <caption className="sr-only">Model display options</caption>
        <thead>
          <tr>
            {["Model", "Parts", "Dashboard", "PDF", "Colour"].map((k) => (
              <th key={k}>{k}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {models.map((m) => (
            <tr key={m.key}>
              <th>{m.label}</th>
              <td>{m.counts.total}</td>
              <td>
                <input
                  type="checkbox"
                  aria-label={"Show " + m.label + " in the dashboard"}
                  checked={m.visible}
                  onChange={(e) => change(m, "dash", e.target.checked)}
                />
              </td>
              <td>
                <input
                  type="checkbox"
                  aria-label={"Include " + m.label + " in PDF"}
                  checked={m.inPdf}
                  onChange={(e) => change(m, "pdf", e.target.checked)}
                />
              </td>
              <td>
                <input
                  type="color"
                  aria-label={"Colour for " + m.label}
                  value={m.color}
                  onChange={(e) =>
                    setMessage(
                      update(m.key, { color: e.target.value })
                        ? ""
                        : "Could not save the model colour.",
                    )
                  }
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
export function TrackerReports({
  models,
  parts,
  duplicates,
  rawCount,
  checks,
  fixture,
  update,
  download,
}: {
  models: TrackerModel[];
  parts: TrackerPart[];
  duplicates: TrackerPart[];
  rawCount: number;
  checks: number;
  fixture: boolean;
  update: UpdateModel;
  download:(name?:string)=>Promise<void>;
}) {
  const key = fixture ? "imds-pdf-opts-fixture" : "imds-pdf-opts";
  const [options, setOptions] = useState(defaults);
  const [error, setError] = useState("");
  const [generating,setGenerating]=useState(false);
  async function exportPdf(name?:string){
    setGenerating(true);setError("");
    try{await download(name);}catch(e){setError(e instanceof Error?e.message:"Could not generate PDF.");}finally{setGenerating(false);}
  }
  const [supplier, setSupplier] = useState("");
  useEffect(() => {
    try {
      const data = JSON.parse(localStorage.getItem(key) || "{}");
      const next = { ...defaults };
      for (const k of Object.keys(defaults) as (keyof typeof defaults)[])
        if (Object.hasOwn(reportControls[k].choices, data[k]))
          next[k] = data[k];
      setOptions(next);
    } catch {
      /* Defaults also support a fresh browser. */
    }
  }, [key]);
  const names = [
    ...new Set(
      models
        .filter((m) => m.inPdf)
        .flatMap((m) => m.parts.map((p) => p.company)),
    ),
  ].sort();
  return (
    <>
      <header className="trk-view-heading">
        <h1>Reports</h1>
        <p>
          PDFs include {models.filter((m) => m.inPdf).length} of {models.length}{" "}
          models. Dashboard scope filters do not apply to exports.
        </p>
      </header>
      <div className="trk-directory-columns">
        <section className="trk-panel">
          <h2>Executive summary</h2>
          <p>
            Model-by-model progress and priority suppliers, followed by one page
            per model.
          </p>
          <button className="btn" disabled={generating} onClick={()=>exportPdf()}>Download executive PDF</button>
        </section>
        <section className="trk-panel">
          <h2>Supplier PDF</h2>
          <label>
            Supplier
            <select
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
            >
              <option value="">Choose a supplier…</option>
              {names.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          {names.includes(supplier) && (
            <button className="btn" disabled={generating} onClick={()=>exportPdf(supplier)}>Download supplier PDF</button>
          )}
        </section>
      </div>
      <section className="trk-panel">
        <h2>PDF options &amp; model display</h2>
        <div className="trk-row">
          {(Object.keys(reportControls) as (keyof typeof reportControls)[]).map(
            (k) => (
              <label key={k}>
                {reportControls[k].label}
                <select
                  value={options[k]}
                  onChange={(e) => {
                    const next = { ...options, [k]: e.target.value };
                    try {
                      localStorage.setItem(key, JSON.stringify(next));
                      setOptions(next);
                      setError("");
                    } catch {
                      setError("Could not save PDF options.");
                    }
                  }}
                >
                  {Object.entries(reportControls[k].choices).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
            ),
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        <ModelDisplay models={models} update={update} />
      </section>
      <section className="trk-panel">
        <h2>Data validation</h2>
        <p>
          {rawCount} source rows → {parts.length} unique parts ·{" "}
          {new Set(parts.map((p) => p.company)).size} suppliers ·{" "}
          {new Set(parts.map((p) => p.model)).size} models
        </p>
        {duplicates.length ? (
          <details>
            <summary>
              {duplicates.length} duplicate part groups ·{" "}
              {rawCount - parts.length} extra rows consolidated
            </summary>
            <ul>
              {duplicates.slice(0, 200).map((p, i) => (
                <li key={p.masterId || i}>
                  {p.company} · {p.model} · {p.partNo} · {p.sourceCount} source
                  rows
                </li>
              ))}
            </ul>
          </details>
        ) : (
          <p>No duplicate parts</p>
        )}
        <p>
          {checks ? (
            <a className="trk-link" href="#check">
              {checks} parts need review
            </a>
          ) : (
            "All statuses recognised"
          )}
        </p>
        {parts.some((p) => !p.partNo) && (
          <p>
            {parts.filter((p) => !p.partNo).length} rows without a part number
          </p>
        )}
      </section>
    </>
  );
}
