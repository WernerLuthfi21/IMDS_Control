"use client";

import { useState } from "react";
import type { TrackerDirectoryData } from "@/lib/tracker/directory-export";
import { nameKey, findEntry, type DirEntry } from "@/lib/followup/directory";
import { confirmAction } from "@/components/ui/confirm-dialog";

type Update = DirEntry & {
  force?: boolean;
  clear?: string[];
  src?: string;
  at?: string;
};
type Backup = TrackerDirectoryData & {
  app?: string;
  mode?: string;
  entries: Record<string, Update>;
};
function applyUpdate(current: TrackerDirectoryData, update: Backup) {
  const next = structuredClone(current),
    entries: Record<string, Update> = (next.entries ??= {});
  for (const [key, source] of Object.entries(update.entries)) {
    const { force, clear, ...incoming } = source;
    const hit = findEntry({ entries }, incoming.name, incoming.code);
    const target = hit && hit.how !== "fuzzy" ? hit.key : key;
    const entry = entries[target];
    if (!entry) {
      entries[target] = {
        ...incoming,
        f: { ...incoming.f },
        m: { ...incoming.m },
        x: [...(incoming.x ?? [])],
      };
      continue;
    }
    const fields = (entry.f ??= {});
    const marks = (entry.m ??= {});
    clear?.forEach((field) => delete fields[field]);
    Object.entries(incoming.f ?? {}).forEach(([field, value]) => {
      if (force || !marks[field]) fields[field] = value;
    });
    if (force)
      Object.keys(incoming.m ?? {}).forEach((field) => {
        marks[field] = 1;
      });
    const extra = (entry.x ??= []),
      known = new Set(extra.map((p) => p.email?.toLowerCase() ?? ""));
    for (const person of incoming.x ?? []) {
      const email = person.email?.toLowerCase() ?? "";
      if (!known.has(email)) {
        extra.push(person);
        known.add(email);
      }
    }
    entry.code ||= incoming.code;
    entry.type ||= incoming.type;
    if (entry.src === "buyer" && incoming.src === "database")
      entry.src = "database";
    entry.at = new Date().toISOString();
  }
  const buyers = (next.buyers ??= {});
  for (const [key, source] of Object.entries(update.buyers ?? {})) {
    const b = (buyers[key] ??= {});
    if (source.full && !b.full) b.full = source.full;
    if (source.email && !b.email) b.email = source.email;
  }
  next.aliases = { ...update.aliases, ...next.aliases };
  return next;
}

export function DirectoryImport({
  data,
  save,
}: {
  data: TrackerDirectoryData;
  save: (data: TrackerDirectoryData) => Promise<void>;
}) {
  const [keep, setKeep] = useState(true),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function importFiles(files: File[], backup: boolean) {
    if (!files.length || busy) return;
    setBusy(true);
    setMessage("");
    try {
      let next = data;
      if (backup) {
        const parsed = JSON.parse(await files[0].text(), (key, value) => {
          if (["__proto__", "constructor", "prototype"].includes(key))
            throw new Error("Invalid directory field.");
          return value;
        }) as Backup;
        if (
          parsed?.app !== "imds-tracker-directory" ||
          !parsed.entries ||
          Array.isArray(parsed.entries) ||
          typeof parsed.entries !== "object" ||
          Object.values(parsed.entries).some(
            (e) => !e || typeof e.name !== "string" || !nameKey(e.name),
          )
        )
          throw new Error("This file is not a directory backup.");
        const merge = parsed.mode === "merge";
        if (
          (merge || Object.keys(data.entries ?? {}).length) &&
          !(await confirmAction({
            title: merge ? "Update the directory?" : "Replace the directory?",
            body: merge
              ? "Merge supplier records and retain manually edited fields except marked corrections."
              : "Replace the current directory with " +
                Object.keys(parsed.entries).length +
                " suppliers from the backup?",
            confirmLabel: merge ? "Update directory" : "Replace",
          }))
        )
          return;
        next = merge
          ? applyUpdate(data, parsed)
          : {
              entries: parsed.entries,
              buyers: parsed.buyers ?? {},
              aliases: parsed.aliases ?? {},
              meta: parsed.meta ?? {},
            };
        if (merge) {
          const at = new Date().toISOString();
          const incoming = Array.isArray(parsed.meta?.files)
            ? parsed.meta.files
            : [];
          const prior = Array.isArray(next.meta?.files) ? next.meta.files : [];
          next.meta = {
            ...next.meta,
            importedAt: at,
            files: [
              ...prior,
              ...incoming.map((f) => ({ name: f.name, at })),
            ].slice(-6),
          };
        }
      } else {
        const { importDirectoryWorkbook } = await import(
          "@/lib/tracker/directory-import"
        );
        const loaded: string[] = [],
          errors: string[] = [];
        for (const file of files) {
          try {
            next = await importDirectoryWorkbook(next, file, keep);
            loaded.push(file.name);
          } catch (e) {
            errors.push(
              file.name +
                " · " +
                (e instanceof Error ? e.message : "Could not read workbook."),
            );
          }
        }
        if (!loaded.length) throw new Error(errors.join(" · "));
        const at = new Date().toISOString(),
          prior = Array.isArray(next.meta?.files) ? next.meta.files : [];
        next.meta = {
          ...next.meta,
          importedAt: at,
          files: [
            ...prior.filter((f) => !loaded.includes(f.name)),
            ...loaded.map((name) => ({ name, at })),
          ].slice(-6),
        };
        await save(next);
        setMessage(["Imported " + loaded.join(", "), ...errors].join(" · "));
        return;
      }
      await save(next);
      setMessage("Directory updated.");
    } catch (err) {
      setMessage(
        err instanceof Error ? err.message : "Could not update the directory.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="trk-panel">
      <summary>Import / update files</summary>
      <label>
        <input
          type="checkbox"
          checked={keep}
          onChange={(e) => setKeep(e.target.checked)}
        />{" "}
        Keep manually edited fields
      </label>
      <label>
        Supplier database or PUD buyer list
        <input
          type="file"
          disabled={busy}
          multiple
          accept=".xlsx,.xlsm"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            void importFiles(files, false);
          }}
        />
      </label>
      <label>
        Restore backup / update file
        <input
          type="file"
          disabled={busy}
          accept=".json,application/json"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            void importFiles(files, true);
          }}
        />
      </label>
      <p role="status">{busy ? "Updating directory…" : message}</p>
    </details>
  );
}
