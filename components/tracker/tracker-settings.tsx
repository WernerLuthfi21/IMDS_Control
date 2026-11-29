"use client";

import { useState } from "react";
import { SettingsTabs } from "@/components/settings-tabs";
import { ModelDisplay, type UpdateModel } from "./tracker-reports";
import type {
  TrackerDueDates,
  TrackerModel,
} from "@/lib/tracker/shared-master";

type Props = {
  models: TrackerModel[];
  due: TrackerDueDates;
  warning: string;
  fixture: boolean;
  canEdit: boolean;
  update: UpdateModel;
  refresh: () => void;
};
function isoDay(date: Date | null) {
  return date
    ? [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
      ].join("-")
    : "";
}
export function TrackerSettings({
  models,
  due,
  warning,
  fixture,
  canEdit,
  update,
  refresh,
}: Props) {
  const [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false),
    [draft, setDraft] = useState<Record<string, string>>({});
  async function save(key: string) {
    if (busy || !Object.hasOwn(draft, key)) return;
    const value = draft[key];
    setBusy(true);
    setStatus("");
    try {
      if (!fixture) {
        if (warning)
          throw new Error("Refresh shared deadlines before editing.");
        const changes = { ...due.models };
        if (value) changes[key] = value;
        else delete changes[key];
        const res = await fetch("/api/imds-master/settings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            key: "due_dates",
            baseVersion: due.version,
            value: { models: changes, suppliers: due.suppliers },
          }),
        });
        const result = await res.json();
        if (!res.ok) {
          if (res.status === 409) refresh();
          throw new Error(result.error || "Could not save the deadline.");
        }
      }
      if (!update(key, { deadline: value }))
        throw new Error(
          "Browser preferences could not be saved. Refresh to see shared deadlines.",
        );
      if (!fixture) refresh();
      setStatus(
        fixture
          ? "Fixture deadline saved."
          : "Due dates saved for the whole team.",
      );
    } catch (err) {
      setStatus(
        err instanceof Error ? err.message : "Could not save the deadline.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header className="trk-view-heading">
        <h1>Settings</h1>
      </header>
      <SettingsTabs
        compact
        syncHash={false}
        label="Tracker settings"
        tabs={[
          {
            id: "source",
            label: "Data source",
            hint: "Workbook and sync",
            content: (
              <section className="trk-panel">
                <h2>Data source</h2>
                <p>
                  Import the master workbook, review column mapping, or
                  reconnect the source in the existing Tracker.
                </p>
                <div className="trk-row">
                  <a className="btn" href="/imds-tracker#settings">
                    Open workbook and source connections
                  </a>
                  <a className="btn" href="/imds-tracker/master">
                    Open shared master
                  </a>
                </div>
              </section>
            ),
          },
          {
            id: "models",
            label: "Models & deadlines",
            hint: "Dates and display",
            content: (
              <>
                <section className="trk-panel">
                  <h2>Models &amp; deadlines</h2>
                  <div className="trk-table-wrap">
                    <table className="trk-table">
                      <thead>
                        <tr>
                          <th>Model</th>
                          <th>Parts</th>
                          <th>Deadline</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {models.map((m) => (
                          <tr key={m.key}>
                            <th>{m.label}</th>
                            <td>{m.counts.total}</td>
                            <td>
                              <input
                                type="date"
                                aria-label={"Deadline for " + m.label}
                                disabled={!canEdit || busy}
                                value={draft[m.key] ?? isoDay(m.deadline)}
                                onChange={(e) =>
                                  setDraft((d) => ({
                                    ...d,
                                    [m.key]: e.target.value,
                                  }))
                                }
                              />
                            </td>
                            <td>
                              <button
                                className="btn"
                                disabled={
                                  !canEdit ||
                                  busy ||
                                  !Object.hasOwn(draft, m.key)
                                }
                                onClick={() => save(m.key)}
                              >
                                Save deadline
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {status && <p role="status">{status}</p>}
                </section>
                <section className="trk-panel">
                  <h2>Model display</h2>
                  <ModelDisplay models={models} update={update} />
                </section>
              </>
            ),
          },
        ]}
      />
    </>
  );
}
