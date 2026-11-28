"use client";

import { useEffect, useState } from "react";
import {
  lastStop,
  sanitizePartLog,
  type PartLog,
  type LogEvent,
} from "@/lib/imds-master/part-log";
import {
  type TrackerModel,
  type TrackerPart,
} from "@/lib/tracker/shared-master";
import { TrackerPartActions } from "./tracker-part-actions";
import type { MasterContact } from "./use-shared-master";

type Props = {
  checks: TrackerPart[];
  stopped: TrackerPart[];
  all: TrackerPart[];
  models: TrackerModel[];
  contacts: MasterContact[];
  fixture: boolean;
  canEdit: boolean;
  refresh: () => void;
};

export function TrackerCheck({
  checks,
  stopped,
  all,
  models,
  contacts,
  fixture,
  canEdit,
  refresh,
}: Props) {
  const [log, setLog] = useState<PartLog>({ checks: {}, events: [] });
  const [tab, setTab] = useState("pending"),
    [q, setQuery] = useState(""),
    [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState(""),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    if (fixture) return;
    const c = new AbortController();
    async function read() {
      const response = await fetch("/api/imds-master/settings?key=part_log", {
        cache: "no-store",
        signal: c.signal,
      });
      if (!response.ok) throw new Error("Could not load the part log.");
      const data = await response.json();
      setLog(sanitizePartLog(data.value));
      setError(data.tableMissing ? "The shared part log is unavailable." : "");
    }
    read().catch(() => {
      if (!c.signal.aborted) setError("Could not refresh the part log.");
    });
    return () => c.abort();
  }, [fixture, revision, checks, stopped]);
  const search = q.trim().toLowerCase();
  const pending = checks.filter((p) =>
    [p.partNo, p.partName, p.company, p.vendorCode, p.model]
      .join(" ")
      .toLowerCase()
      .includes(search),
  );
  const history = log.events
    .filter((e) => e.action === "stop-run")
    .slice()
    .reverse();
  const rows = history.map((e) => ({
    event: e,
    part:
      lastStop(log, e.id) === e
        ? stopped.find((p) => p.masterId === e.id)
        : undefined,
  }));
  stopped
    .filter((p) => !history.some((e) => e.id === p.masterId))
    .forEach((p) => {
      const event: LogEvent = {
        id: p.masterId,
        at: "",
        by: "",
        action: "stop-run",
        reason: "Imported as STOP RUN",
        before: {
          partNo: p.partNo,
          partName: p.partName,
          model: p.model,
          company: p.company,
          status: p.statusRaw,
          vendorCode: p.vendorCode,
          email: String(p.source.main_pic_email || ""),
          targetDate: String(p.source.submission_plan || ""),
        },
      };
      rows.push({ event, part: p });
    });
  const common = {
    models,
    parts: all,
    contacts,
    onSaved: () => {
      refresh();
      setRevision((v) => v + 1);
      setSelected([]);
    },
  };
  return (
    <>
      <header className="trk-view-heading">
        <h1>Check</h1>
        <p>
          Parts we check by hand, for every model. These parts are excluded from
          submission totals.
        </p>
      </header>
      <section className="trk-panel">
        <div className="trk-row">
          {[
            ["pending", "Pending check", checks.length],
            ["log", "Stop run log", rows.length],
          ].map(([id, label, count]) => (
            <button
              className="btn"
              key={id}
              aria-pressed={tab === id}
              onClick={() => setTab(String(id))}
            >
              {label} {count}
            </button>
          ))}
        </div>
        <label>
          Search parts
          <input
            type="search"
            value={q}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {error && <p role="status">{error}</p>}
        {tab === "pending" ? (
          <>
            {canEdit && selected.length > 0 && (
              <TrackerPartActions
                {...common}
                selected={checks.filter((p) => selected.includes(p.masterId))}
                actions={["stop-run"]}
              />
            )}
            {pending.map((p) => (
              <article className="trk-panel" key={p.masterId}>
                <h2>{p.partNo}</h2>
                <p>
                  {p.partName} · {p.model}
                </p>
                <p>
                  Initial supplier ·{" "}
                  {log.checks[p.masterId]?.from.company ?? p.company} ·{" "}
                  {p.vendorCode}
                </p>
                <p>
                  {log.checks[p.masterId]?.reason ||
                    "Imported with status “" + p.statusRaw + "”."}
                </p>
                {canEdit && (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={selected.includes(p.masterId)}
                        onChange={(e) =>
                          setSelected((s) =>
                            e.target.checked
                              ? [...s, p.masterId]
                              : s.filter((id) => id !== p.masterId),
                          )
                        }
                      />{" "}
                      Select {p.partNo}
                    </label>
                    <TrackerPartActions
                      {...common}
                      selected={[p]}
                      actions={["resolve", "stop-run"]}
                    />
                  </>
                )}
              </article>
            ))}
            {!pending.length && <p>Nothing to check</p>}
          </>
        ) : (
          <div className="trk-table-wrap">
            <table className="trk-table">
              <caption className="sr-only">Stop run log, newest first</caption>
              <thead>
                <tr>
                  {[
                    "Stopped",
                    "Part",
                    "Last supplier",
                    "Model",
                    "Last status",
                    "Target date",
                    "PIC",
                    "Reason",
                    "",
                  ].map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows
                  .filter(({ event: e }) =>
                    [
                      e.before.partNo,
                      e.before.partName,
                      e.before.company,
                      e.before.model,
                    ]
                      .join(" ")
                      .toLowerCase()
                      .includes(search),
                  )
                  .map(({ event: e, part }, i) => (
                    <tr key={e.id + i}>
                      <td>
                        {e.at ? new Date(e.at).toLocaleDateString() : "—"}{" "}
                        {e.by}
                      </td>
                      <th>
                        {e.before.partNo} · {e.before.partName}
                      </th>
                      <td>{e.before.company}</td>
                      <td>{e.before.model}</td>
                      <td>{e.before.status}</td>
                      <td>{e.before.targetDate || "—"}</td>
                      <td>{e.before.email || "—"}</td>
                      <td>{e.reason}</td>
                      <td>
                        {part && canEdit && (
                          <TrackerPartActions
                            {...common}
                            selected={[part]}
                            actions={["restore"]}
                          />
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {rows.length === 0 && <p>No part has stopped running</p>}
          </div>
        )}
      </section>
    </>
  );
}
