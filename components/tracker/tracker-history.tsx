"use client";

import { useState } from "react";
import { confirmAction } from "@/components/ui/confirm-dialog";
import { percent } from "@/lib/tracker/shared-master";
import type { TrackerRecap } from "./tracker-storage";

const pct = (s: TrackerRecap) => percent(s.overall.complete, s.overall.total);
const short = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
export function TrackerHistory({
  recaps,
  save,
  clear,
  canSave,
}: {
  recaps: TrackerRecap[];
  save: () => void;
  clear: () => boolean;
  canSave: boolean;
}) {
  const [message, setMessage] = useState("");
  const asc = recaps
    .filter((r) => r.overall && Number.isFinite(Date.parse(r.ts)))
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const latest = asc.at(-1),
    week =
      latest && asc.length > 1
        ? (asc.findLast(
            (s) => Date.parse(s.ts) <= Date.parse(latest.ts) - 7 * 86400000,
          ) ?? asc[0])
        : undefined;
  const pts = asc.slice(-24),
    days = new Set(asc.map((s) => s.dateKey));
  let streak = 0;
  for (
    const date = new Date();
    days.has(date.toISOString().slice(0, 10));
    date.setDate(date.getDate() - 1)
  )
    streak++;
  const x = (i: number) =>
      pts.length === 1 ? 512 : 40 + (944 * i) / (pts.length - 1),
    y = (p: number) => 16 + 174 * (1 - p / 100);
  const line = pts
    .map((s, i) => (i ? "L" : "M") + x(i) + " " + y(pct(s)))
    .join(" ");
  const showReview = asc.some((r) => r.overall.review);
  async function clearHistory() {
    if (
      await confirmAction({
        title: "Clear history?",
        body: "Remove every saved recap from this browser?",
        confirmLabel: "Clear history",
      })
    )
      setMessage(clear() ? "History cleared." : "Could not clear history.");
  }
  return (
    <>
      <header className="trk-view-heading">
        <h1>History</h1>
        <p>
          {latest
            ? asc.length +
              " recaps saved · latest " +
              short(latest.ts) +
              " · oldest " +
              short(asc[0].ts)
            : "No recaps saved yet."}
        </p>
        <div className="trk-row">
          <button
            className="btn btn-primary"
            disabled={!canSave}
            onClick={save}
          >
            Save recap now
          </button>
          <button className="btn" disabled={!latest} onClick={clearHistory}>
            Clear history
          </button>
        </div>
      </header>
      {message && <p role="status">{message}</p>}
      {latest ? (
        <>
          <div className="trk-ledger">
            {[
              [
                "Overall progress",
                pct(latest) + "%",
                week ? pct(latest) - pct(week) : undefined,
              ],
              [
                "Submitted parts",
                latest.overall.complete,
                week
                  ? latest.overall.complete - week.overall.complete
                  : undefined,
              ],
              [
                "Not submitted",
                latest.overall.missing,
                week
                  ? latest.overall.missing - week.overall.missing
                  : undefined,
              ],
              ["Recap streak", streak + "d", undefined],
            ].map(([label, value, delta]) => (
              <article className="trk-kpi" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
                {typeof delta === "number" && (
                  <span>
                    {delta > 0 ? "+" : ""}
                    {delta}
                    {label === "Overall progress" ? " pt" : ""} vs prior recap
                  </span>
                )}
              </article>
            ))}
          </div>
          <section className="trk-panel">
            <svg
              className="trk-history-chart"
              viewBox="0 0 1000 220"
              role="img"
              aria-label={
                "Overall submission progress across " +
                pts.length +
                " saved recaps, latest " +
                pct(latest) +
                " percent"
              }
            >
              {[0, 25, 50, 75, 100].map((v) => (
                <g key={v}>
                  <line
                    x1="40"
                    x2="984"
                    y1={y(v)}
                    y2={y(v)}
                    stroke="var(--line)"
                  />
                  <text x="32" y={y(v) + 4} textAnchor="end">
                    {v}%
                  </text>
                </g>
              ))}
              <path
                d={
                  line + " L " + x(pts.length - 1) + " 190 L " + x(0) + " 190 Z"
                }
                fill="var(--lilac)"
              />
              <path
                d={line}
                fill="none"
                stroke="var(--violet)"
                strokeWidth="3"
              />
              {pts.map((s, i) => (
                <circle
                  key={s.id + i}
                  cx={x(i)}
                  cy={y(pct(s))}
                  r={s.manual ? 5 : 3.4}
                  fill={s.manual ? "var(--brand-text)" : "var(--violet)"}
                >
                  <title>
                    {short(s.ts)} · {pct(s)}% · {s.manual ? "manual" : "daily"}
                  </title>
                </circle>
              ))}
              <text x="40" y="212">
                {short(pts[0].ts)}
              </text>
              <text x="984" y="212" textAnchor="end">
                {short(latest.ts)}
              </text>
            </svg>
            <p>Daily auto-recap · Manual recap</p>
          </section>
          <section className="trk-panel trk-table-wrap">
            <table className="trk-table">
              <caption className="sr-only">Saved recaps, newest first</caption>
              <thead>
                <tr>
                  {[
                    "Saved",
                    "Type",
                    "Total",
                    "Submitted",
                    "Working",
                    "Not submitted",
                    ...(showReview ? ["Review"] : []),
                    "Overall",
                  ].map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {asc
                  .slice()
                  .reverse()
                  .slice(0, 200)
                  .map((s, i) => (
                    <tr key={s.id + i}>
                      <th>{new Date(s.ts).toLocaleString()}</th>
                      <td>{s.manual ? "Manual" : "Auto"}</td>
                      <td>{s.overall.total}</td>
                      <td>{s.overall.complete}</td>
                      <td>{s.overall.process}</td>
                      <td>{s.overall.missing}</td>
                      {showReview && <td>{s.overall.review || 0}</td>}
                      <td>{pct(s)}%</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>
        </>
      ) : (
        <p>No recap saved yet</p>
      )}
    </>
  );
}
