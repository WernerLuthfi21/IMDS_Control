"use client";
// Custom (yellow): a free sending tool, not tied to IMDS. Type who, write what, drop files, send by e-mail or WhatsApp.
import { DEFAULT_TEMPLATES, PLACEHOLDERS } from "@/lib/outreach/templates";
import { AutoSend } from "./auto-send";
import { useOutreachTemplates } from "./kit";
import { ManualSend } from "./manual-send";
import { TemplateStudio } from "./template-studio";
import type { Mode, Section } from "./outreach-hub";

export function CustomOutreach({ section, mode, fixture = false }: { section: Section; mode: Mode; fixture?: boolean }) {
  const tpl = useOutreachTemplates(fixture);
  if (section === "email" || section === "whatsapp") return mode === "manual"
    ? <ManualSend key={section} scope="custom" channel={section} templates={tpl.list}/>
    : <AutoSend key={section} scope="custom" channel={section} templates={tpl.list} fixture={fixture} audience={{ kind: "list", list: [], editable: true }}/>;
  return <TemplateStudio items={tpl.list.filter((t) => t.scope === "custom")} canEdit={tpl.canEdit} newId={(c) => "custom-" + c + "-" + Math.random().toString(36).slice(2, 9)}
    save={(list) => tpl.save([...tpl.list.filter((t) => t.scope !== "custom"), ...list.map((t) => ({ ...t, scope: "custom" as const }))])}
    fields={() => PLACEHOLDERS.custom} defaults={(id) => DEFAULT_TEMPLATES.find((d) => d.id === id)}/>;
}
