"use client";

import { useState } from "react";
import {
  dateLabel,
  isSupplierAction,
  localDate,
  type TrackerPart,
  type TrackerModel,
  type TrackerDueDates,
} from "@/lib/tracker/shared-master";
import { ModelChips } from "./tracker-progress";

export function TrackerQueues({
  parts,
  models,
  due,
  fixture,
  compose,
  modelScope,
}: {
  parts: TrackerPart[];
  models: TrackerModel[];
  due: TrackerDueDates;
  fixture: boolean;
  compose: (company: string) => string;
  modelScope: string;
}) {
  const [queue, setQueue] = useState("Overdue"),
    [unit, setUnit] = useState("Parts");
  const open = parts.filter((p) => isSupplierAction(p.status)),
    today = new Date();
  today.setHours(0, 0, 0, 0);
  let saved: Record<string, string> = {};
  try {
    saved =
      JSON.parse(
        localStorage.getItem(
          fixture ? "imds-promise-dates-fixture" : "imds-promise-dates",
        ) || "{}",
      ) || {};
  } catch {}
  const promise = (p: TrackerPart) =>
    p.promiseDate ||
    saved[
      [
        p.company,
        p.model === "__UNASSIGNED__" ? "UNASSIGNED" : p.model,
        p.partNo,
      ]
        .join("|")
        .toUpperCase()
    ] ||
    "";
  const overdue = (p: TrackerPart) =>
    [p.targetDate, localDate(promise(p))].some((d) => d && d < today);
  const groups = (rows: TrackerPart[]) =>
    Array.from(Map.groupBy(rows, (p) => p.company));
  const late = groups(open.filter(overdue)),
    all = groups(open),
    missing = groups(open.filter((p) => !p.targetDate));
  const plans = open
    .filter((p) => promise(p))
    .sort((a, b) => promise(a).localeCompare(promise(b)));
  const scoped = models.filter(
    (m) => m.visible && (!modelScope || m.key === modelScope),
  );
  const deadlines = scoped.filter((m) => m.deadline && !m.done);
  const lanes = [
    ["Overdue", late.length, "supplier"],
    ["Outstanding", all.length, "supplier"],
    ["No target date", open.filter((p) => !p.targetDate).length, "part"],
    ["Submission plans", plans.length, "plan"],
    ["Deadlines", deadlines.length, "model"],
  ] as const;
  const rows =
    queue === "Overdue" ? late : queue === "Outstanding" ? all : missing;
  const completion = (name: string, n: number) => {
    const count = parts.filter((p) => p.company === name).length;
    return Math.round((100 * (count - n)) / count);
  };
  const sorted = rows.sort(
    (a, b) =>
      b[1].length - a[1].length ||
      (queue === "Outstanding"
        ? completion(a[0], a[1].length) - completion(b[0], b[1].length)
        : 0),
  );
  const stats = (rows: TrackerPart[]) => {
    const open = rows.filter((p) => isSupplierAction(p.status));
    const grouped =
      unit === "Parts"
        ? open.map((p) => [p])
        : groups(open).map(([, rows]) => rows);
    const set = grouped.filter((g) => g.some((p) => p.targetDate)).length;
    return [
      grouped.length,
      set,
      grouped.length - set,
      grouped.filter((g) => g.some((p) => p.targetDate && p.targetDate < today))
        .length,
    ];
  };
  return (
    <section className="trk-panel">
      <div className="trk-row">
        {lanes.map(([name, n, label]) => (
          <button
            className="btn"
            key={name}
            aria-pressed={name === queue}
            onClick={() => setQueue(name)}
          >
            {name} · {n} {label}
            {n !== 1 ? "s" : ""}
          </button>
        ))}
      </div>
      {queue === "Submission plans" ? (
        <>
          <div className="trk-row" role="group" aria-label="Count by">
            {["Parts", "Suppliers"].map((u) => (
              <button
                className="btn"
                key={u}
                aria-pressed={u === unit}
                onClick={() => setUnit(u)}
              >
                {u}
              </button>
            ))}
          </div>
          <div className="trk-table-wrap">
            <table className="trk-table">
              <thead>
                <tr>
                  {[
                    "Model",
                    unit + " not submitted",
                    "Target date set",
                    "Target date missing",
                    "Target date overdue",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {scoped
                  .filter((m) =>
                    m.parts.some((p) => isSupplierAction(p.status)),
                  )
                  .map((m) => (
                    <tr key={m.key}>
                      <th>{m.label}</th>
                      {stats(m.parts).map((n, i) => (
                        <td key={i}>{n}</td>
                      ))}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <h3>Supplier-promised plan dates ({plans.length})</h3>
          <ul>
            {plans.slice(0, 100).map((p) => (
              <li key={p.masterId}>
                {p.company} · {p.partNo} · {p.model} · {promise(p)}
              </li>
            ))}
          </ul>
        </>
      ) : queue === "Deadlines" ? (
        <div className="trk-table-wrap">
          <table className="trk-table">
            <thead>
              <tr>
                <th>Model</th>
                <th>Deadline</th>
                <th>Progress</th>
              </tr>
            </thead>
            <tbody>
              {deadlines.map((m) => (
                <tr key={m.key}>
                  <th>{m.label}</th>
                  <td>{dateLabel(m.deadline!)}</td>
                  <td>{m.progress}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="trk-table-wrap">
          <table className="trk-table">
            <thead>
              <tr>
                <th>Supplier</th>
                <th>Models</th>
                <th>Parts</th>
                {queue === "Outstanding" && (
                  <>
                    <th>Done</th>
                    <th>Nearest deadline</th>
                  </>
                )}
                {queue === "Overdue" && <th>Oldest target</th>}
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map(([name, rows]) => {
                const keys = [...new Set(rows.map((p) => p.model))];
                const dates = keys
                  .map(
                    (k) =>
                      localDate(
                        due.suppliers[name.trim().toUpperCase() + "|" + k],
                      ) || models.find((m) => m.key === k)?.deadline,
                  )
                  .filter((d): d is Date => !!d);
                const targets = rows
                  .map((r) => r.targetDate)
                  .filter((d): d is Date => !!d);
                return (
                  <tr key={name}>
                    <th>{name}</th>
                    <td>
                      <ModelChips keys={keys} models={models} />
                    </td>
                    <td>{rows.length}</td>
                    {queue === "Outstanding" && (
                      <>
                        <td>{completion(name, rows.length)}%</td>
                        <td>
                          {dates.length
                            ? dateLabel(
                                new Date(Math.min(...dates.map(Number))),
                              )
                            : "—"}
                        </td>
                      </>
                    )}
                    {queue === "Overdue" && (
                      <td>
                        {targets.length
                          ? dateLabel(
                              new Date(Math.min(...targets.map(Number))),
                            )
                          : "—"}
                      </td>
                    )}
                    <td className="trk-actions-cell">
                      <a className="trk-link" href={compose(name)}>
                        Remind
                      </a>
                      <CopyParts parts={rows.map((r) => r.partNo)} label={`Copy ${name} part numbers`} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!sorted.length && <p>No suppliers in this queue.</p>}
          {sorted.length > 0 && (
            <p className="trk-copy-all">
              <CopyParts parts={sorted.flatMap(([, rows]) => rows.map((r) => r.partNo))} label="Copy all part numbers in this queue" text="Copy all part numbers" />
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** One click: the part numbers (one per line, no duplicates) on the clipboard, ready to paste into IMDS / Excel. */
export function CopyParts({ parts, label, text = "Copy parts" }: { parts: string[]; label: string; text?: string }) {
  const [done, setDone] = useState("");
  const list = [...new Set(parts.map((p) => p.trim()).filter(Boolean))];
  async function copy() {
    try { await navigator.clipboard.writeText(list.join("\n")); setDone(`Copied ${list.length}`); }
    catch { setDone("Copy blocked by the browser"); }
    window.setTimeout(() => setDone(""), 2500);
  }
  return <button type="button" className="btn btn-sm trk-copy" aria-label={label} title={label} disabled={!list.length} onClick={() => void copy()}>
    <span aria-live="polite">{done || text}</span>
  </button>;
}
