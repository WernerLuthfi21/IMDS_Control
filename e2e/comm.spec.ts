import { expect, test, type Page } from "@playwright/test";
import { approve, changedSinceApproval } from "../lib/comm/approval";
import { activeConsent, estimateCost } from "../lib/comm/eligibility";
import { filesFor } from "../lib/comm/outbox";
import { CAPS } from "../lib/comm/providers/types";
import { missingVariables, render, valuesFor } from "../lib/comm/render";
import { slotsBetween } from "../lib/comm/schedule";
import type { Campaign, Consent, Contact, TemplateRevision } from "../lib/comm/types";
import { auditContrast } from "./contrast";

// SYNTHETIC stateful stand-in for /api/comm (no Supabase): same lib/comm rules as the route. Two people: the page
// user ("me") and a second approver whose actions the stub applies when asked.
function backend() {
  const st = { me: "u-author", templates: [] as Record<string, unknown>[], revisions: [] as TemplateRevision[], campaigns: [] as (Campaign & { version: number })[], contacts: [] as Contact[], consents: [] as (Consent & { id: string; contact_id: string; revoked_at: string | null })[], files: [] as Record<string, unknown>[], relays: [] as Record<string, unknown>[], calls: [] as string[] };
  const view = () => ({ role: "admin", me: st.me, can: { compose: true, approve: true, schedule: true, send: true, stop: true, audit: true, consent: true }, templates: st.templates, revisions: st.revisions,
    campaigns: st.campaigns.map((c) => { const r = st.revisions.find((x) => x.id === c.revisionId); return { ...c, changed: r ? changedSinceApproval(c, r) : [] }; }), contacts: st.contacts,
    consents: st.consents, files: st.files, jobs: [], caps: CAPS, provider: { whatsapp: false, worker: false, mode: st.relays.length ? "relay" : "off", relays: st.relays } });
  async function handle(page: Page) {
    await page.route("**/api/comm", async (route) => {
      const req = route.request();
      if (req.method() === "GET") return route.fulfill({ json: view() });
      if ((req.headers()["content-type"] || "").startsWith("multipart/")) {
        const body = req.postDataBuffer()!.toString("latin1"), name = /filename="([^"]+)"/.exec(body)![1], idm = /name="id"\r\n\r\n([^\r]*)/.exec(body);
        const id = idm?.[1] || "f-agenda", version = st.files.filter((f) => f.id === id).length + 1;
        st.files.push({ id, version, name, mime: "application/pdf", size: 1200, sha256: "s" + version, owner_contact_id: null, available: true });
        st.calls.push("upload:" + id + "@" + version);
        return route.fulfill({ json: { id, version, name } });
      }
      const b = req.postDataJSON(); st.calls.push(b.action);
      const now = "2026-12-01T01:00:00.000Z";
      switch (b.action) {
        case "save-revision": {
          let tid = b.templateId; if (!tid) { tid = "t" + (st.templates.length + 1); st.templates.push({ id: tid, name: b.name, purpose: b.purpose, channel: b.channel, archived_at: null, created_by: st.me }); }
          const top = st.revisions.filter((r) => r.templateId === tid).sort((a, z) => z.rev - a.rev)[0];
          if (top?.status === "draft") { Object.assign(top, { content: b.content, variables: b.variables, language: b.language }); return route.fulfill({ json: { templateId: tid, revisionId: top.id, rev: top.rev, problems: [] } }); }
          const r: TemplateRevision = { id: "r" + (st.revisions.length + 1), templateId: tid, rev: (top?.rev || 0) + 1, language: b.language, content: b.content, variables: b.variables, status: "draft", createdBy: st.me, createdAt: now };
          st.revisions.push(r); return route.fulfill({ json: { templateId: tid, revisionId: r.id, rev: r.rev, problems: [] } });
        }
        case "approve-revision": { const r = st.revisions.find((x) => x.id === b.revisionId)!; if (r.createdBy === st.me) return route.fulfill({ status: 409, json: { error: "A second person must approve: you wrote this revision." } }); Object.assign(r, { status: "approved", approvedBy: st.me }); return route.fulfill({ json: { ok: true } }); }
        case "upsert-contact": st.contacts = st.contacts.filter((c) => c.id !== b.contact.id).concat(b.contact); return route.fulfill({ json: { ok: true } });
        case "record-consent": { if (!b.source || !b.evidence) return route.fulfill({ status: 400, json: { error: "Consent needs a source and evidence (e.g. registration form, signed sheet). Group membership is not consent." } });
          st.consents.push({ id: "k" + st.consents.length, contact_id: b.contactId, contactId: b.contactId, channel: b.channel, purpose: b.purpose, grantedAt: "2026-11-01T00:00:00Z", granted_at: "2026-11-01T00:00:00Z", source: b.source, evidence: b.evidence, revoked_at: null } as never); return route.fulfill({ json: { id: "k" } }); }
        case "save-campaign": {
          const c = b.campaign; if (c.id) { const cur = st.campaigns.find((x) => x.id === c.id)!; if (b.baseVersion !== cur.version) return route.fulfill({ status: 409, json: { error: "Someone else changed this campaign." } }); Object.assign(cur, c, { status: "draft", version: cur.version + 1 }); return route.fulfill({ json: { id: c.id, version: cur.version } }); }
          const n = { ...c, id: "c" + (st.campaigns.length + 1), status: "draft", createdBy: st.me, version: 1 }; st.campaigns.push(n); return route.fulfill({ json: { id: n.id, version: 1 } });
        }
        case "preview": {
          const c = b.campaign as Campaign, rev = st.revisions.find((x) => x.id === c.revisionId)!, people = st.contacts.filter((p) => c.audience.contactIds.includes(p.id)), at = new Date(now);
          const perRecipient = people.map((p) => { const v = valuesFor(p, c.values || {}); return { contactId: p.id, name: p.name, address: p.email, rendered: render(rev.content, v), missing: missingVariables(rev.variables, v, p.id), files: filesFor(c, p.id).files.map((f) => f.name + " v" + f.version), consent: Boolean(activeConsent(st.consents as Consent[], p.id, c.channel, c.purpose, at)) }; });
          return route.fulfill({ json: { perRecipient, slots: slotsBetween(c.schedule, at, new Date("2027-01-01T00:00:00Z"), c.limits, c.schedule.kind === "relative" ? c.values?.[c.schedule.to] : undefined), cost: estimateCost(people.length, 1, c.limits), channelWarning: null, problems: [] } });
        }
        case "approve-campaign": { const c = st.campaigns.find((x) => x.id === b.id)!, r = st.revisions.find((x) => x.id === c.revisionId)!;
          if (c.createdBy === st.me) return route.fulfill({ status: 409, json: { error: "A second person must approve the campaign." } });
          c.approval = approve(c, r, st.me, now); c.status = "approved"; return route.fulfill({ json: { ok: true } }); }
        case "activate": { const c = st.campaigns.find((x) => x.id === b.id)!, r = st.revisions.find((x) => x.id === c.revisionId)!; const ch = changedSinceApproval(c, r);
          if (ch.length) return route.fulfill({ status: 409, json: { error: "Changed since approval: " + ch.join(", ") + ". Approve again." } }); c.status = "active"; return route.fulfill({ json: { ok: true, status: "active" } }); }
        case "create-relay": st.relays.push({ id: "r1", name: "WA Relay", createdAt: "2026-11-29T15:00:00Z", lastSeen: null, connected: false, number: "", sentToday: 0, dailyCap: 0, version: "", qr: null });
          return route.fulfill({ json: { id: "r1", windows: "@echo off\r\nrem synthetic", unix: "#!/usr/bin/env bash" } });
        default: return route.fulfill({ status: 400, json: { error: "unknown" } });
      }
    });
  }
  return { st, handle };
}

test("non-IMDS training invitation through the UI: template, agenda, consent, H-1 schedule, change before approval, four-eyes", async ({ page }, info) => {
  const be = backend();
  await be.handle(page);
  page.on("dialog", (d) => d.accept(d.message().startsWith("Value name") ? (be.st.calls.includes("value-1") ? "training_start" : (be.st.calls.push("value-1"), "venue")) : undefined));
  await page.goto("/communications#templates");
  const ed = page.getByRole("region", { name: "Template editor" });
  await ed.getByLabel("Name").fill("Training reminder");
  await ed.getByLabel("Purpose").fill("training-invitation");
  await ed.getByLabel("Subject").fill("Reminder: {session} tomorrow");
  await ed.getByLabel("Message").fill("Hello {name},\nSee you at {session}, {venue}.");
  for (const [k, l, s] of [["session", "Session", "Safety 101"], ["venue", "Venue", "Room A"]]) {
    await ed.getByRole("button", { name: "+ Variable" }).click();
    const i = await ed.getByLabel(/^key \d+$/).count();
    await ed.getByLabel("key " + i).fill(k); await ed.getByLabel("label " + i).fill(l); await ed.getByLabel("Sample " + i).fill(s);
  }
  await expect(ed.getByLabel("Template preview")).toContainText("Reminder: Safety 101 tomorrow");
  await ed.getByRole("button", { name: "Save draft" }).click();
  await expect(ed.getByRole("status")).toContainText("Saved as draft rev 1");
  await expect(ed.getByRole("button", { name: "Approve rev 1" })).toBeDisabled(); // author cannot approve
  be.st.me = "u-approver"; await page.reload(); await page.getByRole("tab", { name: /Templates/ }).click();
  await page.getByRole("button", { name: /Training reminder/ }).click();
  await page.getByRole("button", { name: "Approve rev 1" }).click();
  await expect(page.getByRole("region", { name: "Template editor" }).getByRole("status")).toContainText("Revision approved");
  be.st.me = "u-author"; await page.reload();
  // Files: agenda v1.
  await page.getByRole("tab", { name: /Files/ }).click();
  await page.getByLabel(/Upload \(PDF/).setInputFiles({ name: "Agenda.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 synthetic agenda") });
  await expect(page.getByRole("region", { name: "Files" }).getByRole("status")).toContainText("v1");
  // Contacts and consent (no IMDS data anywhere).
  await page.getByRole("tab", { name: /Contacts/ }).click();
  const cc = page.getByRole("region", { name: "Contacts and consent" });
  for (const [id, name, session] of [["t-1", "Rina", "Chemical safety"], ["t-2", "Budi", ""]]) {
    await cc.getByLabel("Id (stable)").fill(id); await cc.getByLabel("Name", { exact: true }).fill(name); await cc.getByRole("textbox", { name: "E-mail" }).fill(id + "@example.invalid");
    await cc.getByLabel(/Attributes/).fill(session ? "session=" + session : ""); await cc.getByRole("button", { name: "Save contact" }).click();
  }
  await cc.getByRole("combobox", { name: "Contact" }).selectOption("t-1"); await cc.getByLabel("Purpose").fill("training-invitation");
  await cc.getByRole("button", { name: "Record consent" }).click();
  await expect(cc.getByRole("alert")).toContainText("Group membership is not consent");
  await cc.getByLabel("Source").fill("Registration form"); await cc.getByLabel("Evidence").fill("Form response 17");
  await cc.getByRole("button", { name: "Record consent" }).click();
  await expect(cc.getByRole("status")).toContainText("Consent recorded");
  // Campaign with H-1 schedule.
  await page.getByRole("tab", { name: /Campaigns/ }).click();
  const cp = page.getByRole("region", { name: "Campaign editor" });
  await cp.getByLabel("Name").fill("Safety training — reminder");
  await cp.getByLabel(/^Purpose/).fill("training-invitation");
  await cp.getByLabel("Sender").fill("Training team");
  await cp.getByLabel("Template revision").selectOption({ label: "Training reminder · rev 1 · approved" });
  await cp.getByRole("checkbox", { name: /Rina/ }).check(); await cp.getByRole("checkbox", { name: /Budi/ }).check();
  await cp.getByRole("checkbox", { name: /Agenda.pdf/ }).check();
  await cp.getByRole("button", { name: "+ Value" }).click(); await cp.getByLabel("Value venue").fill("Room A");
  await cp.getByRole("button", { name: "+ Value" }).click(); await cp.getByLabel("Value training_start").fill("2026-12-03T02:00:00Z");
  await cp.getByLabel("Type").selectOption("relative");
  await cp.getByRole("button", { name: "Save draft" }).click();
  await expect(cp.getByRole("status")).toContainText("Campaign saved");
  await cp.getByRole("button", { name: "Preview per recipient" }).click();
  const pv = cp.getByRole("region", { name: "Preview per recipient" });
  await expect(pv).toContainText("Reminder: Chemical safety tomorrow");
  await expect(pv).toContainText("Agenda.pdf v1");
  await expect(pv).toContainText("Missing session");       // Budi: field named
  await expect(pv).toContainText("no consent → skipped");  // Budi has no consent
  await expect(pv).toContainText("02/12/2026, 09:00:00");  // H-1 in WIB
  await page.screenshot({ path: info.outputPath("comm-campaign-preview.png"), fullPage: true });
  // Agenda changes before approval → v2 is what gets approved.
  await page.getByRole("tab", { name: /Files/ }).click();
  await page.getByLabel("New version of").selectOption("f-agenda");
  await page.getByLabel(/Upload \(PDF/).setInputFiles({ name: "Agenda.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 synthetic agenda v2") });
  await page.getByRole("tab", { name: /Campaigns/ }).click();
  await expect(cp.getByText("A newer version of Agenda.pdf exists")).toBeVisible();
  await cp.getByRole("checkbox", { name: /Agenda.pdf/ }).uncheck(); await cp.getByRole("checkbox", { name: /Agenda.pdf/ }).check();
  await cp.getByRole("button", { name: "Save draft" }).click();
  await expect(cp.getByRole("button", { name: "Approve" })).toBeDisabled(); // creator cannot approve
  be.st.me = "u-approver"; await page.reload(); await page.getByRole("tab", { name: /Campaigns/ }).click();
  await page.getByRole("button", { name: /Safety training/ }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByRole("region", { name: "Campaign editor" }).getByRole("status")).toContainText("Campaign approved");
  expect(be.st.campaigns[0].sharedFiles.map((f) => f.version)).toEqual([2]);
  // Change after approval → back to draft, the UI says what needs approval again.
  await page.getByRole("region", { name: "Campaign editor" }).getByLabel("Value venue").fill("Room B");
  await page.getByRole("region", { name: "Campaign editor" }).getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("region", { name: "Campaign editor" }).getByText(/Changed since approval: values/)).toBeVisible();
  expect(JSON.stringify(be.st)).not.toMatch(/part_no|partNo|vendor|IMDS STATUS/i);
});

for (const theme of ["light", "dark"] as const) test(`Communications page passes the contrast audit in ${theme}`, async ({ page }) => {
  const be = backend(); await be.handle(page);
  await page.addInitScript((t) => { try { localStorage.setItem("imds-theme", t); } catch { /* blocked */ } }, theme);
  await page.goto("/communications#campaigns");
  await expect(page.getByRole("region", { name: "Campaign editor" })).toBeVisible();
  expect(await auditContrast(page)).toEqual([]);
});

test("WhatsApp relay: download the installer, the QR appears on the page, then Connected", async ({ page }) => {
  const be = backend(); await be.handle(page);
  await page.goto("/communications#relay");
  const box = page.getByRole("region", { name: "WhatsApp relay setup" });
  const [dl] = await Promise.all([page.waitForEvent("download"), box.getByRole("button", { name: "Set up WhatsApp relay" }).click()]);
  expect(dl.suggestedFilename()).toMatch(/^setup-imds-wa-relay\.(cmd|sh)$/);
  await expect(box.getByText("Waiting for the PC…")).toBeVisible();
  Object.assign(be.st.relays[0], { qr: "2@SYNTHETIC-PAIRING-CODE", lastSeen: "2026-11-29T15:01:00Z" });
  await expect(box.getByRole("img", { name: "WhatsApp pairing QR code" })).toBeVisible({ timeout: 10_000 });
  Object.assign(be.st.relays[0], { qr: null, connected: true, number: "62812•••111", sentToday: 3, dailyCap: 40 });
  await expect(box.getByText(/Sending from 62812•••111 · 3\/40 today/)).toBeVisible({ timeout: 10_000 });
  expect(await auditContrast(page)).toEqual([]);
});
