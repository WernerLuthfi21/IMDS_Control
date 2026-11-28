"use client";

import { useEffect, useState } from "react";
import { TrackerQueues } from "./tracker-queues";
import { SettingsTabs } from "@/components/settings-tabs";
import { confirmAction } from "@/components/ui/confirm-dialog";
import {
  DEFAULT_CONFIG,
  KINDS,
  KIND_LABEL,
  PLACEHOLDERS,
  sanitizeConfig,
  type FollowupConfig,
  type Template,
} from "@/lib/followup/center";
import {
  DAY_NAMES,
  describe,
  newAutomation,
  type Automation,
} from "@/lib/followup/schedule";
import {
  isSupplierAction,
  type TrackerPart,
  type TrackerModel,
  type TrackerDueDates,
} from "@/lib/tracker/shared-master";
import { renderSupplierEmail } from "@/lib/followup/render";
import type { LibraryFile } from "@/lib/followup/library";

type FileInfo = Omit<LibraryFile, "base64">;
type Settings = { value: FollowupConfig; version: number };
type Props = {
  modelScope: string;
  parts: TrackerPart[];
  models: TrackerModel[];
  due: TrackerDueDates;
  fixture: boolean;
  compose: (company: string) => string;
};

function TemplateEditor({
  config,
  canEdit,
  save,
}: {
  config: FollowupConfig;
  canEdit: boolean;
  save: (cfg: FollowupConfig) => Promise<void>;
}) {
  const [id, setId] = useState(config.templates[0]?.id);
  const [drafts, setDrafts] = useState<Record<string, Template>>({});
  const [busy, setBusy] = useState(false),
    [status, setStatus] = useState("");
  const selected = drafts[id] ?? config.templates.find((t) => t.id === id);
  if (!selected) return <p>No templates available.</p>;
  const template = selected;
  function patch(changes: Partial<Template>) {
    setDrafts((old) => ({ ...old, [id]: { ...template, ...changes } }));
    setStatus("");
  }
  async function store() {
    setBusy(true);
    try {
      await save({
        ...config,
        templates: config.templates.map((t) => drafts[t.id] ?? t),
      });
      setDrafts({});
      setStatus("Templates saved.");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Could not save templates.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="trk-panel">
      <h2>Email templates</h2>
      <label>
        Template
        <select value={id} onChange={(e) => setId(e.target.value)}>
          {config.templates.map((t) => (
            <option value={t.id} key={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Name
        <input
          value={template.name}
          readOnly={!canEdit}
          onChange={(e) => patch({ name: e.target.value })}
        />
      </label>
      <label>
        Subject
        <input
          value={template.subject}
          readOnly={!canEdit}
          onChange={(e) => patch({ subject: e.target.value })}
        />
      </label>
      <label>
        Message body
        <textarea
          rows={12}
          value={template.body}
          readOnly={!canEdit}
          onChange={(e) => patch({ body: e.target.value })}
        />
      </label>
      <details>
        <summary>Available placeholders</summary>
        <p>{PLACEHOLDERS.join(" · ")}</p>
      </details>
      {canEdit && (
        <button
          type="button"
          className="btn"
          disabled={busy || !Object.keys(drafts).length}
          onClick={store}
        >
          Save templates
        </button>
      )}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
function Automatic({
  config,
  canEdit,
  save,
}: {
  config: FollowupConfig;
  canEdit: boolean;
  save: (cfg: FollowupConfig) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Automation | null>(null),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState("");
  function patch(change: Partial<Automation>) {
    setDraft((a) => (a ? { ...a, ...change } : null));
  }
  async function store() {
    if (!draft) return;
    setBusy(true);
    try {
      const list = config.automations.some((a) => a.id === draft.id)
        ? config.automations.map((a) => (a.id === draft.id ? draft : a))
        : [...config.automations, draft];
      await save({ ...config, automations: list });
      setDraft(null);
      setStatus("Automation configuration saved.");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Could not save automation.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="trk-panel">
      <h2>Automatic follow-ups</h2>
      {config.automations.length === 0 && <p>No automations configured.</p>}
      {config.automations.map((a) => (
        <div className="trk-row" key={a.id}>
          <b>{a.name}</b>
          <span>
            {a.enabled ? "Enabled" : "Paused"} · {describe(a)}
          </span>
          {canEdit && (
            <button
              className="btn"
              onClick={() => setDraft(structuredClone(a))}
            >
              Edit
            </button>
          )}
        </div>
      ))}
      {canEdit && !draft && (
        <button
          className="btn"
          onClick={() =>
            setDraft(
              newAutomation(
                crypto.randomUUID(),
                new Date().toISOString().slice(0, 10),
              ),
            )
          }
        >
          Add automation
        </button>
      )}
      {draft && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void store();
          }}
        >
          <label>
            Name
            <input
              required
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </label>
          <label>
            Message kind
            <select
              value={draft.kind}
              onChange={(e) =>
                patch({
                  kind: e.target.value as Automation["kind"],
                  templateId: "",
                })
              }
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Template
            <select
              value={draft.templateId}
              onChange={(e) => patch({ templateId: e.target.value })}
            >
              <option value="">Default template</option>
              {config.templates
                .filter((t) => t.kind === draft.kind)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>
          </label>
          <div className="trk-row">
            <label>
              Frequency
              <select
                value={draft.frequency}
                onChange={(e) =>
                  patch({
                    frequency: e.target.value as Automation["frequency"],
                  })
                }
              >
                {["weekly", "biweekly", "monthly"].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label>
              Hour (WIB)
              <input
                type="number"
                required
                min={0}
                max={23}
                value={draft.hour}
                onChange={(e) => patch({ hour: e.target.valueAsNumber })}
              />
            </label>
          </div>
          {draft.frequency === "biweekly" && (
            <label>
              Anchor date
              <input
                type="date"
                required
                value={draft.anchor}
                onChange={(e) => patch({ anchor: e.target.value })}
              />
            </label>
          )}
          {draft.frequency === "monthly" && (
            <label>
              Week of month
              <select
                value={draft.monthWeek}
                onChange={(e) => patch({ monthWeek: Number(e.target.value) })}
              >
                {["First", "Second", "Third", "Fourth", "Last"].map((s, i) => (
                  <option key={s} value={i + 1}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          )}
          <fieldset>
            <legend>Days (WIB)</legend>
            {DAY_NAMES.map((s, i) => (
              <label key={s}>
                <input
                  type="checkbox"
                  checked={draft.days.includes(i)}
                  onChange={(e) =>
                    patch({
                      days: e.target.checked
                        ? [...draft.days, i]
                        : draft.days.filter((d) => d !== i),
                    })
                  }
                />
                {s}
              </label>
            ))}
          </fieldset>
          <label>
            Maximum suppliers
            <input
              type="number"
              min="1"
              required
              value={draft.maxSuppliers}
              onChange={(e) => patch({ maxSuppliers: e.target.valueAsNumber })}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => patch({ enabled: e.target.checked })}
            />{" "}
            Enabled
          </label>
          <div className="trk-row">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => setDraft(null)}
            >
              Cancel
            </button>
            <button className="btn" disabled={busy || !draft.days.length}>
              Save configuration
            </button>
          </div>
        </form>
      )}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
export function TrackerFollowup({
  modelScope,
  parts,
  models,
  due,
  fixture,
  compose,
}: Props) {
  const [settings, setSettings] = useState<Settings | null>(
    fixture ? { value: DEFAULT_CONFIG, version: 1 } : null,
  );
  const [canEdit, setCanEdit] = useState(fixture),
    [files, setFiles] = useState<FileInfo[]>([]),
    [error, setError] = useState("");
  const [picked, setPicked] = useState(""),
    [templateId, setTemplateId] = useState(""),
    [working, setWorking] = useState(false);

  const [senders, setSenders] = useState<string[]>(
      fixture ? ["Fixture sender"] : [],
    ),
    [sender, setSender] = useState("");
  const [fileNotice, setFileNotice] = useState(""),
    [fileBusy, setFileBusy] = useState(false);
  useEffect(() => {
    if (fixture) return;
    const c = new AbortController();
    async function read(url: string) {
      const r = await fetch(url, { cache: "no-store", signal: c.signal });
      if (!r.ok) throw new Error("Could not load follow-up configuration.");
      return r.json();
    }
    Promise.all([
      read("/api/imds-master/settings?key=followup_config"),
      read("/api/imds-master/followups"),
      read("/api/imds-master/attachments"),
    ])
      .then(([cfg, account, library]) => {
        setSettings({ value: sanitizeConfig(cfg.value), version: cfg.version });
        setCanEdit(Boolean(account.canConfigure) && !cfg.tableMissing);
        setSenders(
          (account.senders ?? []).map((s: { name: string }) => s.name),
        );
        setFiles(library.files ?? []);
        if (library.error) setFileNotice(library.error);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(e.message);
      });
    return () => c.abort();
  }, [fixture]);
  async function save(value: FollowupConfig) {
    if (!settings || !canEdit)
      throw new Error("Workspace configuration access is required.");
    let version = settings.version + 1;
    if (!fixture) {
      const r = await fetch("/api/imds-master/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: "followup_config",
          value,
          baseVersion: settings.version,
        }),
      });
      const result = await r.json();
      if (!r.ok)
        throw new Error(result.error || "Could not save configuration.");
      version = result.version;
    }
    setSettings({ value: sanitizeConfig(value), version });
  }
  async function changeFile(file?: File, remove?: FileInfo) {
    if (fileBusy || !canEdit) return;
    if (
      remove &&
      !(await confirmAction({
        title: "Remove " + remove.name + "?",
        body: "Remove this file from the shared attachment library.",
        confirmLabel: "Remove",
      }))
    )
      return;
    setFileBusy(true);
    try {
      if (file && file.size > 3 * 1024 * 1024)
        throw new Error("Use a file of at most 3 MB.");
      if (fixture) {
        if (file)
          setFiles((list) => [
            ...list,
            {
              id: crypto.randomUUID(),
              name: file.name,
              contentType: file.type,
              size: file.size,
              by: "Fixture user",
              at: new Date().toISOString(),
            },
          ]);
        else setFiles((list) => list.filter((f) => f.id !== remove?.id));
      } else {
        const base = "/api/imds-master/attachments";
        const body = file
          ? await new Promise<string>((resolve, reject) => {
              const r = new FileReader();
              r.onload = () => resolve(String(r.result).split(",")[1]);
              r.onerror = () => reject(new Error("Could not read the file."));
              r.readAsDataURL(file);
            })
          : "";
        const res = file
          ? await fetch(base, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                name: file.name,
                contentType: file.type,
                base64: body,
              }),
            })
          : await fetch(base + "?id=" + encodeURIComponent(remove!.id), {
              method: "DELETE",
            });
        if (!res.ok)
          throw new Error(
            (await res.json()).error || "Could not change the file library.",
          );
        const list = await fetch(base, { cache: "no-store" });
        if (!list.ok)
          throw new Error("Refresh to load the updated file library.");
        setFiles((await list.json()).files ?? []);
      }
      setFileNotice("File library updated.");
    } catch (e) {
      setFileNotice(
        e instanceof Error ? e.message : "Could not update the file library.",
      );
    } finally {
      setFileBusy(false);
    }
  }
  const [edits, setEdits] = useState<
    Record<string, { subject?: string; body?: string }>
  >({});
  const [composeError, setComposeError] = useState("");
  const eligible = parts.filter(
    (p) => isSupplierAction(p.status) || (working && p.status === "process"),
  );
  const names = [...new Set(eligible.map((p) => p.company))].sort();
  const company = names.includes(picked) ? picked : names[0] || "";
  const selected = eligible.filter((p) => p.company === company);
  const config = settings?.value;
  const template =
    config?.templates.find((t) => t.id === templateId) ??
    config?.templates.find((t) => t.id === config.defaults.followup);
  const preview =
    template && config && selected.length
      ? renderSupplierEmail({
          template,
          config,
          kind: template.kind,
          supplier: company,
          code: selected[0].vendorCode,
          due,
          sender: sender || senders[0] || "",
          parts: selected.map((p) => ({
            partNo: p.partNo,
            partName: p.partName,
            model: p.model,
            status: p.status,
            target: String(p.source.submission_plan || "").slice(0, 10) || null,
          })),
          modelOrder: models.map((m) => m.key),
          now: new Date(),
        })
      : null;
  const scopeIds = selected
    .map((p) => p.masterId)
    .filter(Boolean)
    .sort();
  const editKey = JSON.stringify([
    company,
    template?.id,
    sender || senders[0],
    scopeIds,
    preview?.subject,
    preview?.body,
  ]);
  const edit = edits[editKey] ?? {};
  function changeDraft(field: "subject" | "body", value: string) {
    setEdits((list) => ({
      ...list,
      [editKey]: { ...list[editKey], [field]: value },
    }));
  }
  function reviewDraft(event: React.MouseEvent<HTMLAnchorElement>) {
    if (!preview || !template) return;
    try {
      sessionStorage.setItem(
        "imds-tracker-compose-handoff",
        JSON.stringify({
          company,
          kind: template.kind,
          template: template.id,
          sender: sender || senders[0],
          working,
          models: modelScope ? [modelScope] : [],
          ids: scopeIds,
          edits: edit,
        }),
      );
    } catch {
      event.preventDefault();
      setComposeError(
        "The browser could not carry this draft into the composer. Copy your edits before opening the existing Tracker.",
      );
    }
  }
  return (
    <>
      <header className="trk-view-heading">
        <h1>Follow-up</h1>
        <p>Who to chase, and what they owe</p>
      </header>
      {error && <p role="alert">{error}</p>}
      {!settings && !error && <p role="status">Loading follow-up settings…</p>}
      {settings && (
        <SettingsTabs
          compact
          syncHash={false}
          label="Follow-up view"
          tabs={[
            {
              id: "queues",
              label: "Needs follow-up",
              hint: "Supplier queues",
              content: (
                <TrackerQueues
                  parts={parts}
                  models={models}
                  due={due}
                  fixture={fixture}
                  compose={compose}
                  modelScope={modelScope}
                />
              ),
            },
            {
              id: "email",
              label: "Compose email",
              hint: "Supplier preview",
              content: (
                <section className="trk-panel">
                  <label>
                    Supplier
                    <select
                      value={company}
                      onChange={(e) => setPicked(e.target.value)}
                    >
                      {names.map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={working}
                      onChange={(e) => setWorking(e.target.checked)}
                    />{" "}
                    Include working parts
                  </label>
                  <label>
                    Template
                    <select
                      value={template?.id ?? ""}
                      onChange={(e) => setTemplateId(e.target.value)}
                    >
                      {settings.value.templates
                        .filter((t) => t.kind !== "recap")
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Sender
                    <select
                      value={sender || senders[0] || ""}
                      onChange={(e) => setSender(e.target.value)}
                    >
                      {senders.map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                  {preview && (
                    <>
                      <h2>Message preview</h2>
                      <label>
                        Draft subject
                        <input
                          value={edit.subject ?? preview.subject}
                          onChange={(e) =>
                            changeDraft("subject", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Draft body
                        <textarea
                          rows={12}
                          value={edit.body ?? preview.body}
                          onChange={(e) => changeDraft("body", e.target.value)}
                        />
                      </label>
                    </>
                  )}
                  {composeError && <p role="alert">{composeError}</p>}
                  {company && (
                    <a
                      className="btn"
                      onClick={reviewDraft}
                      href={compose(company).replace(
                        "action=reminder",
                        "action=review-draft",
                      )}
                    >
                      Open existing composer for {company}
                    </a>
                  )}
                </section>
              ),
            },
            {
              id: "auto",
              label: "Automatic",
              hint: "Schedules",
              content: (
                <Automatic
                  config={settings.value}
                  canEdit={canEdit}
                  save={save}
                />
              ),
            },
            {
              id: "templates",
              label: "Templates & rules",
              hint: "Message content",
              content: (
                <TemplateEditor
                  config={settings.value}
                  canEdit={canEdit}
                  save={save}
                />
              ),
            },
            {
              id: "files",
              label: "Attachments",
              hint: "File library",
              content: (
                <section className="trk-panel">
                  <h2>File library</h2>
                  {files.length === 0 && <p>No files in the library.</p>}
                  {files.map((f) => (
                    <div className="trk-row" key={f.id}>
                      {fixture ? (
                        <span>{f.name}</span>
                      ) : (
                        <a
                          href={
                            "/api/imds-master/attachments?id=" +
                            encodeURIComponent(f.id)
                          }
                        >
                          {f.name}
                        </a>
                      )}
                      <span>{Math.ceil(f.size / 1024)} KB</span>
                      {canEdit && (
                        <button
                          className="btn"
                          disabled={fileBusy}
                          onClick={() => changeFile(undefined, f)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                  {canEdit && (
                    <label>
                      Add attachment
                      <input
                        type="file"
                        disabled={fileBusy}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (f) void changeFile(f);
                        }}
                      />
                    </label>
                  )}
                  {fileNotice && <p role="status">{fileNotice}</p>}
                </section>
              ),
            },
          ]}
        />
      )}
      <div className="trk-row">
        <a className="btn" href="/imds-tracker#followup">
          Open all follow-up controls
        </a>
        <a className="btn" href="/follow-up?channel=whatsapp">
          WhatsApp drafts
        </a>
      </div>
    </>
  );
}
