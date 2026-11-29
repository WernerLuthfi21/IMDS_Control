"use client";

import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { SettingsTabs } from "@/components/settings-tabs";
import { confirmAction } from "@/components/ui/confirm-dialog";
import {
  buildModelRegistry,
  buildTrackerDataset,
  emptyScope,
  generalStatuses,
  scopeParts,
  type GeneralStatus,
  type TrackerScope,
} from "@/lib/tracker/shared-master";
import {
  trackerViews,
  trackerViewFromHash,
  type TrackerView,
} from "./foundation-state";
import { TrackerSuppliers } from "./tracker-suppliers";
import { TrackerReports } from "./tracker-reports";
import { TrackerSettings } from "./tracker-settings";
import { TrackerFollowup } from "./tracker-followup";
import { TrackerHistory } from "./tracker-history";
import { TrackerCheck } from "./tracker-check";
import { TrackerDirectory } from "./tracker-directory";
import { TrackerModels } from "./tracker-models";
import { TrackerOverview } from "./tracker-overview";
import { useTrackerStorage } from "./tracker-storage";
import { useSharedMaster, type MasterSnapshot } from "./use-shared-master";
import type { TrackerDueDates } from "@/lib/tracker/shared-master";
import "./tracker-workspace.css";

type Props = {
  canEdit?: boolean;
  fixture?: { snapshot: MasterSnapshot; dueDates: TrackerDueDates };
};

function legacyLink(
  view: TrackerView,
  scope: TrackerScope,
  extra: Record<string, string> = {},
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...scope, ...extra }))
    if (value) params.set(key, value);
  if (params.size) params.set("from", "tracker-migration");
  return (
    "/imds-tracker" + (params.size ? "?" + params.toString() : "") + "#" + view
  );
}

function FixtureControls() {
  const [note, setNote] = useState("");
  return (
    <section className="trk-panel">
      <h2>Theme and interaction fixture</h2>
      <SettingsTabs
        compact
        syncHash={false}
        label="Fixture sections"
        tabs={[
          {
            id: "source",
            label: "Data source",
            hint: "Synthetic only",
            content: (
              <div className="trk-row">
                <button
                  type="button"
                  className="btn"
                  onClick={async () =>
                    setNote(
                      (await confirmAction({
                        title: "Fixture confirmation",
                        body: "No operation is performed.",
                        confirmLabel: "Confirm",
                      }))
                        ? "Confirmed fixture"
                        : "Cancelled fixture",
                    )
                  }
                >
                  Open confirmation
                </button>
                <button type="button" className="btn" disabled>
                  Unavailable action
                </button>
                <span role="status">{note}</span>
              </div>
            ),
          },
          {
            id: "models",
            label: "Models & display",
            hint: "Local controls",
            content: (
              <label>
                Model name
                <input defaultValue="FIXTURE-MODEL" />
              </label>
            ),
          },
          {
            id: "templates",
            label: "Templates",
            hint: "Local draft",
            content: (
              <>
                <label>
                  Channel
                  <select defaultValue="Email">
                    <option>Email</option>
                    <option>WhatsApp</option>
                  </select>
                </label>
                <label>
                  Message preview
                  <textarea defaultValue="Synthetic draft. No recipient." />
                </label>
              </>
            ),
          },
        ]}
      />
    </section>
  );
}

export function TrackerFoundation({ fixture, canEdit = false }: Props) {
  const [view, setView] = useState<TrackerView>("overview");
  const [scope, setScope] = useState<TrackerScope>(emptyScope);
  const [notice, setNotice] = useState("");
  const [readyToReadHash, setReadyToReadHash] = useState(false);
  const master = useSharedMaster(fixture);
  const storage = useTrackerStorage(Boolean(fixture));
  const dataset = useMemo(
    () => buildTrackerDataset(master.snapshot?.rows ?? []),
    [master.snapshot],
  );
  const models = useMemo(
    () =>
      buildModelRegistry(dataset.active, storage.preferences, master.dueDates),
    [dataset.active, storage.preferences, master.dueDates],
  );
  const selectedModel = models.find(
    (model) => model.key === scope.model && model.visible,
  );
  const activeScope =
    selectedModel || !models.length ? scope : { ...scope, model: "" };
  const current = trackerViews.find((item) => item.id === view)!;

  useEffect(() => {
    const read = () => {
      // The skip target and nested controls do not select a primary view.
      if (location.hash === "#main-content") return;
      const [hash, search] = location.hash.split("?");
      const next = trackerViewFromHash(hash);
      if (next === "suppliers" && search) {
        const params = new URLSearchParams(search);
        const status = params.get("status") || "";
        setScope({
          model: params.get("model") || "",
          supplier: params.get("supplier") || "",
          query: params.get("query") || "",
          urgency: params.get("urgency") || "",
          status: generalStatuses.includes(status as GeneralStatus)
            ? (status as GeneralStatus)
            : "",
        });
      }
      setView(next);
      document.title =
        trackerViews.find((item) => item.id === next)!.label +
        " · IMDS Tracker";
    };
    read();
    setReadyToReadHash(true);
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  useEffect(() => {
    const requested = new URLSearchParams(location.search)
      .get("supplier")
      ?.trim();
    // Existing supplier deep links belong to the supplier drawer until its
    // React counterpart is available.
    if (requested && !location.hash) location.hash = "suppliers";
  }, []);

  const saveAutoRecap = useEffectEvent(() => {
    if (
      dataset.active.length &&
      storage.storageReady &&
      master.state === "ready"
    )
      storage.saveRecap(models, false);
  });
  useEffect(() => {
    saveAutoRecap();
  }, [dataset, master.state, storage.storageReady]);

  function saveRecap() {
    setNotice(
      storage.saveRecap(models, true)
        ? "Recap saved · " + new Date().toLocaleString()
        : "The recap could not be saved — browser storage is unavailable or full.",
    );
  }

  function selectModel(model: string, openView: boolean) {
    setScope((current) =>
      openView ? { ...current, model, status: "" } : { ...current, model },
    );
    if (openView) location.hash = "models";
  }

  function existing(target: TrackerView, extra?: Record<string, string>) {
    if (target === "suppliers") {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries({ ...activeScope, ...extra }))
        if (value) params.set(key, value);
      return "#" + target + (params.size ? "?" + params.toString() : "");
    }
    return fixture ? "#" + target : legacyLink(target, activeScope, extra);
  }
  const supplierLink = (name: string) =>
    existing("suppliers", { supplier: name, action: "supplier" });
  const isUnavailable = !master.snapshot || master.state === "restricted";
  const hasParts = dataset.active.length > 0;

  return (
    <section
      className="trk-foundation trk-workspace"
      aria-label="Tracker migration foundation"
    >
      {fixture && <p className="trk-caption">SYNTHETIC FIXTURE</p>}
      {readyToReadHash && !fixture && (
        <div className="trk-source-state">
          <span role="status">
            {master.state === "loading"
              ? "Checking shared master…"
              : master.state === "ready"
                ? "Shared master live"
                : master.message}
            {master.state === "error" &&
              master.snapshot &&
              " Last loaded data is shown."}
          </span>
          {master.state !== "restricted" && (
            <button
              type="button"
              className="btn"
              disabled={master.state === "loading"}
              onClick={master.refresh}
            >
              Refresh
            </button>
          )}
        </div>
      )}
      {readyToReadHash && master.dueWarning && !isUnavailable && (
        <p className="trk-caption" role="status">
          {master.dueWarning}
        </p>
      )}
      {readyToReadHash && !isUnavailable && hasParts && selectedModel && (
        <div className="trk-row trk-scope" aria-label="Active filters">
          <span>Model</span>
          <b translate="no">{selectedModel.label}</b>
          <button
            type="button"
            className="trk-link"
            onClick={() => selectModel("", false)}
          >
            Clear model filter
          </button>
        </div>
      )}
      {readyToReadHash && !isUnavailable && hasParts && view === "overview" && (
        <TrackerOverview
          models={models}
          base={scopeParts(dataset.active, models, activeScope)}
          selectedModel={activeScope.model}
          status={scope.status}
          refreshedAt={master.snapshot!.refreshedAt}
          checkCount={dataset.checks.length + dataset.stopped.length}
          recaps={storage.recaps}
          fixture={Boolean(fixture)}
          selectModel={(model) => selectModel(model, true)}
          supplierList={(status: GeneralStatus) =>
            existing("suppliers", { status })
          }
          supplierLink={supplierLink}
          reminderLink={(name) =>
            existing("followup", { supplier: name, action: "reminder" })
          }
          saveRecap={saveRecap}
          settings={existing("settings")}
          followUp={existing("followup")}
          recapEmail={existing("followup", { action: "recap-email" })}
          reports={existing("reports", { action: "executive-report" })}
          check={existing("check")}
        />
      )}
      {readyToReadHash && !isUnavailable && hasParts && view === "models" && (
        <TrackerModels
          models={models}
          selected={activeScope.model}
          select={(model) => selectModel(model, false)}
          supplierList={existing("suppliers")}
          followUp={existing("followup")}
          settings={existing("settings")}
          supplierLink={supplierLink}
        />
      )}
      {readyToReadHash && view === "followup" && !isUnavailable && (
        <TrackerFollowup
          modelScope={activeScope.model}
          parts={scopeParts(dataset.active, models, activeScope)}
          models={models}
          due={master.dueDates}
          fixture={Boolean(fixture)}
          compose={(name) =>
            legacyLink("followup", activeScope, {
              supplier: name,
              action: "reminder",
            })
          }
          supplierPdf={async (name) => {
            // The same drawing as the Supplier PDF button; the server attaches these bytes unchanged.
            const { trackerPdf } = await import("@/lib/tracker/pdf-export");
            const { pdfToBase64 } = await import("./tracker-composer");
            const { doc, name: filename } = trackerPdf(
              {
                models,
                due: master.dueDates,
                refreshedAt: master.snapshot!.refreshedAt,
                contacts: master.snapshot!.contacts,
                fixture: Boolean(fixture),
              },
              name,
            );
            return { name: filename, base64: pdfToBase64(doc.output("arraybuffer")) };
          }}
        />
      )}
      {readyToReadHash && view === "history" && !isUnavailable && (
        <TrackerHistory
          recaps={storage.recaps}
          save={saveRecap}
          clear={storage.clearRecaps}
          canSave={hasParts}
        />
      )}
      {readyToReadHash && view === "settings" && (
        <>
          <TrackerSettings
            models={models}
            due={master.dueDates}
            warning={master.dueWarning}
            fixture={Boolean(fixture)}
            canEdit={!isUnavailable && (canEdit || Boolean(fixture))}
            update={storage.updateModel}
            refresh={master.refresh}
          />
          {fixture && <FixtureControls />}
        </>
      )}
      {readyToReadHash && view === "reports" && !isUnavailable && (
        <TrackerReports
          models={models}
          parts={dataset.all}
          duplicates={dataset.duplicates}
          rawCount={dataset.rawCount}
          checks={dataset.checks.length}
          fixture={Boolean(fixture)}
          update={storage.updateModel}
          download={async (name) => {
            const { trackerPdf } = await import("@/lib/tracker/pdf-export");
            const { doc, name: filename } = trackerPdf(
              {
                models,
                due: master.dueDates,
                refreshedAt: master.snapshot!.refreshedAt,
                contacts: master.snapshot!.contacts,
                fixture: Boolean(fixture),
              },
              name,
            );
            doc.save(filename);
          }}
        />
      )}
      {readyToReadHash && view === "check" && !isUnavailable && (
        <TrackerCheck
          checks={dataset.checks}
          stopped={dataset.stopped}
          all={dataset.all}
          models={models}
          contacts={master.snapshot!.contacts}
          fixture={Boolean(fixture)}
          canEdit={canEdit || Boolean(fixture)}
          refresh={master.refresh}
        />
      )}
      {readyToReadHash && view === "directory" && (
        <TrackerDirectory
          canEdit={canEdit || Boolean(fixture)}
          fixture={Boolean(fixture)}
          parts={dataset.active}
          manage={legacyLink("directory", activeScope)}
        />
      )}
      {readyToReadHash && view === "suppliers" && !isUnavailable && (
        <TrackerSuppliers
          canEdit={canEdit || Boolean(fixture)}
          onSaved={master.refresh}
          parts={dataset.active}
          models={models}
          contacts={master.snapshot!.contacts}
          scope={activeScope}
          changeScope={setScope}
          details={(name) =>
            legacyLink("suppliers", activeScope, {
              supplier: name,
              action: "supplier",
            })
          }
          reminder={(name) =>
            legacyLink("followup", activeScope, {
              supplier: name,
              action: "reminder",
            })
          }
          due={master.dueDates}
          fixture={Boolean(fixture)}
          pdf={async (name) => {
            const { trackerPdf } = await import("@/lib/tracker/pdf-export");
            const { doc, name: filename } = trackerPdf(
              {
                models,
                due: master.dueDates,
                refreshedAt: master.snapshot!.refreshedAt,
                contacts: master.snapshot!.contacts,
                fixture: Boolean(fixture),
              },
              name,
            );
            doc.save(filename);
          }}
        />
      )}
      {readyToReadHash &&
        !["directory", "settings"].includes(view) &&
        (["overview", "models"].includes(view) || isUnavailable) &&
        (isUnavailable || !hasParts) && (
          <section className="trk-panel">
            <h1>{view === "overview" ? "IMDS Tracker" : current.label}</h1>
            {!isUnavailable && (
              <>
                <h2>No part list yet</h2>
                <p>Upload the IMDS Remaining master in Settings.</p>
                {!fixture && (
                  <div>
                    <a className="btn btn-primary" href={existing("settings")}>
                      Upload master
                    </a>
                  </div>
                )}
              </>
            )}
          </section>
        )}
      {notice && (
        <p className="trk-recap-notice" role="status">
          {notice}
        </p>
      )}
      {!fixture && readyToReadHash && (
        <p>
          <a className="trk-link" href={legacyLink(view, activeScope)}>
            Open existing {current.label}
          </a>
        </p>
      )}
    </section>
  );
}
