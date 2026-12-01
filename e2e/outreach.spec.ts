import { Workbook } from "exceljs";
import { expect, test, type Page } from "@playwright/test";
import { auditContrast } from "./contrast";

// SYNTHETIC stand-ins for the APIs behind Follow-up & Campaigns. Nothing is sent: every POST is recorded and answered.
/** Blast now / Save automation first show what will happen; confirm it in the dialog. */
async function confirmSend(page: Page, label: RegExp = /^Send \d+ now$/) {
  const d = page.getByRole("dialog");
  await expect(d.getByLabel("Message preview")).toBeVisible();
  await d.getByRole("button", { name: label }).click();
}

function stub() {
  const st = { posts: [] as Record<string, unknown>[], uploads: 0, templatesPut: [] as Record<string, unknown>[], followups: [] as Record<string, unknown>[], campaigns: [] as Record<string, unknown>[] };
  async function handle(page: Page) {
    await page.route("**/api/comm", async (route) => {
      const req = route.request();
      if (req.method() === "GET") return route.fulfill({ json: { role: "admin", provider: { mode: "relay", relays: [{ id: "r1", name: "WA Relay", createdAt: "2026-11-29T00:00:00Z", lastSeen: new Date().toISOString(), connected: true, number: "62812•••111", sentToday: 2, dailyCap: 40, version: "1", qr: null }] }, campaigns: st.campaigns, jobs: [] } });
      if ((req.headers()["content-type"] || "").startsWith("multipart/form-data")) { st.uploads++; return route.fulfill({ json: { id: "f-" + st.uploads, version: 1, name: "agenda.pdf", mime: "application/pdf", size: 9, sha256: "x".repeat(64) } }); }
      const b = req.postDataJSON(); st.posts.push(b);
      if (b.action === "audience-preview") return route.fulfill({ json: { contacts: [
        { id: "judgement:S100", name: "Rina", email: "rina@seals.example.invalid", phone: "6281200000101", values: { supplier: "PT Synthetic Seals", supplierCode: "S100", count: "2", partNo: "SYN-0001, SYN-0003", errorType: "Mass tolerance range" } },
        { id: "judgement:S200", name: "S200", email: null, phone: null, values: { supplier: "S200", supplierCode: "S200", count: "1", partNo: "SYN-0002", errorType: "Substance missing" } }] } });
      if (b.action === "quick-send") {
        if (b.mode === "schedule") { st.campaigns.push({ id: "c" + st.campaigns.length, name: b.name || "Scheduled", purpose: `outreach-${b.scope}-${b.channel}`, channel: b.channel, status: "active", schedule: b.schedule, limits: { dailyCap: b.safety.dailyCap, cooldownHours: 72, quiet: null }, audience: b.live ? { contactIds: [], source: b.source } : { contactIds: (b.recipients || []).map((_: unknown, i: number) => "p" + i) } }); return route.fulfill({ json: { scheduled: true, recipients: (b.recipients || []).length, live: !!b.live } }); }
        const n = b.mode === "test" || b.live ? 1 : (b.recipients || []).length;
        return route.fulfill({ json: { campaignId: "q" + st.posts.length, queued: n, skipped: [], note: `${n} queued for the WhatsApp relay.` } });
      }
      if (b.action === "send-status") return route.fulfill({ json: { jobs: (b.ids as string[]).flatMap((id, k) => k > 0 ? [{ id: "j" + id, campaignId: id, name: "Rina", address: "+62813•••999", status: "sent", reason: null, at: "2026-11-30T12:00:00Z", attempts: 1 }] : [
        { id: "j1", campaignId: id, name: "Rina", address: "+62812•••890", status: "delivered", reason: null, at: "2026-11-30T12:00:00Z", attempts: 1 },
        { id: "j2", campaignId: id, name: "Budi", address: "+62813•••222", status: "failed", reason: "NOT_ON_WHATSAPP: this number has no WhatsApp", at: "2026-11-30T12:00:00Z", attempts: 1 }]), runs: [] } });
      return route.fulfill({ status: 400, json: { error: "unknown" } });
    });
    await page.route("**/api/automation/status", (r) => r.fulfill({ json: { configured: { excel: false, email: true, secret: true }, counts: {}, lastError: null } }));
    await page.route("**/api/automation/candidates", (r) => r.fulfill({ json: { candidates: [
      { id: "11111111-1111-4111-8111-111111111111", source_record_key: "K1", delivery_part_no: "SYN-0001", supplier_code: "S100", error_type_label: "Mass tolerance range", hasContact: true, followup: null },
      { id: "22222222-2222-4222-8222-222222222222", source_record_key: "K2", delivery_part_no: "SYN-0002", supplier_code: "S200", error_type_label: "Substance missing", hasContact: false, followup: "SENT" }] } }));
    await page.route("**/api/suppliers/contacts", (r) => r.fulfill({ json: { contacts: [{ id: "c1", supplier_code: "S100", supplier_name: "PT Synthetic Seals", contact_name: "Rina", email: "rina@seals.example.invalid", contact_role: "IMDS PIC" }] } }));
    await page.route("**/api/followups", (r) => { if (r.request().method() === "POST") st.followups.push(r.request().postDataJSON()); return r.fulfill({ json: { followup: { id: "fu-1" } } }); });
    await page.route("**/api/imds-master/settings**", (r) => {
      if (r.request().method() === "PUT") { st.templatesPut.push(r.request().postDataJSON()); return r.fulfill({ json: { version: st.templatesPut.length } }); }
      const key = new URL(r.request().url()).searchParams.get("key");
      if (key === "directory") return r.fulfill({ json: { value: { entries: { s100: { name: "PT Synthetic Seals", code: "S100", type: "COMPONENT", f: { pic1_name: "Rina", pic1_position: "Engineering - Development", pic1_phone: "0812 0000 0101", pd_name: "Pres Synthetic", pd_phone: "0811 0000 0201", staff_name: "Staff Synthetic", staff_phone: "Aris : +62 896-0000-0301, Adi : +62 896-0000-0302", region: "Karawang Suppliers", hq_country: "Japan", buyer: "Puguh", wa_added: "1", plant1: "Jl. Sintetis 1, Karawang" } },
        s200: { name: "PT Synthetic Steel", code: "S200", type: "DIRECT MATERIAL", f: { pic1_name: "Budi", pic1_phone: "0813 0000 0101", region: "Jakarta Suppliers", hq_country: "Indonesia" } } } }, version: 1 } });
      return r.fulfill({ json: { value: null, version: 0 } });
    });
    await page.route("**/api/imds-master/tracker-data", (r) => r.fulfill({ status: 403, json: { error: "restricted" } }));
  }
  return { st, handle };
}

test("Custom (yellow) WhatsApp automate: typed numbers, dropped file, test to me, then blast", async ({ page }) => {
  const be = stub(); await be.handle(page);
  page.on("dialog", (d) => void d.accept());
  await page.goto("/follow-up");
  await page.getByRole("radio", { name: /Custom/ }).click();
  await page.getByRole("tab", { name: "WhatsApp" }).click();
  await page.getByRole("radio", { name: /Automate/ }).click();
  await expect(page.getByText(/Connected · 62812•••111/)).toBeVisible();
  await page.getByLabel(/WhatsApp numbers · one per line/).fill("Rina, 0812 3456 7890\n+62 813 1111 2222\nnot a number");
  await expect(page.getByText("Not understood: not a number")).toBeVisible();
  await page.getByLabel("Text for {message}").fill("Mohon update IMDS minggu ini.");
  await page.getByLabel("Attach files").setInputFiles({ name: "agenda.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 synthetic") });
  await expect(page.getByRole("list", { name: "Attached files" })).toContainText("agenda.pdf");
  await page.getByLabel("Your WhatsApp number (for the test)").fill("0812 9999 0000");
  await page.getByRole("button", { name: "Send test to me" }).click();
  await expect(page.getByText(/^Test: 1 queued/)).toBeVisible();
  await page.getByRole("button", { name: /Blast now · 2/ }).click();
  await confirmSend(page);
  await expect(page.getByText(/^2 queued for the WhatsApp relay/)).toBeVisible();
  const sends = be.st.posts.filter((p) => p.action === "quick-send");
  expect(sends.map((p) => p.mode)).toEqual(["test", "now"]);
  expect(sends[1]).toMatchObject({ scope: "custom", channel: "whatsapp", recipients: [{ name: "Rina", address: "6281234567890" }, { name: "+6281311112222", address: "6281311112222" }] });
  expect((sends[1].files as unknown[]).length).toBe(1);
  expect(sends[0].testTo).toBe("0812 9999 0000");
});

test("Custom e-mail manual: Outlook draft per recipient with the dropped file attached", async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.goto("/follow-up#custom/email/manual");
  await page.getByLabel(/E-mail addresses · one per line/).fill("Rina Wati, rina@seals.example.invalid");
  await page.getByLabel("Text for {message}").fill("Please update IMDS this week.");
  await page.getByLabel("Attach files").setInputFiles({ name: "agenda.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 synthetic") });
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Outlook draft" }).click()]);
  expect(dl.suggestedFilename()).toBe("draft-Rina-Wati.eml");
  const eml = await (await dl.createReadStream()).toArray().then((c) => Buffer.concat(c).toString());
  expect(eml).toContain("X-Unsent: 1"); expect(eml).toContain("agenda.pdf"); expect(eml).toContain("rina@seals.example.invalid");
  expect(be.st.posts).toEqual([]);
});

test("Judgement WhatsApp automate: the list comes ready from the database; blast now sends to the live list", async ({ page }) => {
  const be = stub(); await be.handle(page);
  page.on("dialog", (d) => void d.accept());
  await page.goto("/follow-up#judgement/whatsapp/auto");
  const table = page.getByRole("table", { name: "Recipients from the database" });
  await expect(table.getByRole("cell", { name: "PT Synthetic Seals S100" })).toBeVisible();
  await expect(page.getByText("1 without WhatsApp number")).toBeVisible();
  await expect(page.getByRole("radio", { name: /refreshed before every run/ })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: /Blast now · 1/ }).click();
  await confirmSend(page);
  await expect(page.getByText(/1 queued/)).toBeVisible();
  const send = be.st.posts.find((p) => p.action === "quick-send")!;
  expect(send).toMatchObject({ scope: "judgement", channel: "whatsapp", mode: "now", source: "judgement", live: true, urgent: true });
  expect(String(send.body)).toContain("{partNo}");
});

test("Judgement e-mail manual records the follow-up for the picked record; schedules appear in the list", async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.goto("/follow-up?itemId=11111111-1111-4111-8111-111111111111");
  await expect(page.getByText(/1 of 1 selected record\(s\) have a supplier PIC e-mail/)).toBeVisible();
  await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Outlook draft" }).click()]);
  await expect.poll(() => be.st.followups.length).toBe(1);
  expect(be.st.followups[0]).toMatchObject({ itemId: "11111111-1111-4111-8111-111111111111", supplierCode: "S100", recipientEmail: "rina@seals.example.invalid" });
  expect(String(be.st.followups[0].subject)).toContain("SYN-0001");
  // Custom e-mail → Automate → weekly schedule.
  await page.goto("/follow-up#custom/email/auto");
  await page.getByLabel(/E-mail addresses · one per line/).fill("andi@seals.example.invalid");
  await page.getByLabel("Text for {message}").fill("Weekly reminder.");
  await page.getByRole("radio", { name: "Repeat" }).click();
  await page.getByLabel("How often").selectOption("biweekly");
  await page.getByRole("button", { name: "Fri", exact: true }).click();
  await page.getByLabel("Time (WIB)").fill("13:30");
  await page.getByText("Change", { exact: true }).click();
  await page.getByLabel(/Max messages per day/).fill("25");
  await expect(page.getByText(/Every 2 weeks on Mon, Fri · 13:30 WIB · max 25\/day/)).toBeVisible();
  await expect(page.getByText(/^Next: /)).toBeVisible();
  await page.getByRole("button", { name: "Save automation" }).click();
  await confirmSend(page, /^Save automation$/);
  await expect(page.getByText(/Automation saved/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Your automations" })).toContainText("Every 2 weeks on Mon, Fri · 13:30 WIB");
  const saved = be.st.posts.find((p) => p.mode === "schedule")!;
  expect(saved).toMatchObject({ schedule: { kind: "recurring", rrule: { freq: "biweekly", byDay: [1, 5], hour: 13, minute: 30 } }, safety: { dailyCap: 25, cooldownDays: 3, hours: { from: "08:00", to: "17:00" } } });
});

test("Templates: same editor everywhere; edits are saved with the scope", async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.goto("/follow-up#custom/templates");
  await page.getByRole("button", { name: /Invitation/ }).click();
  await page.getByLabel("Subject").fill("Invitation: synthetic kick-off");
  await page.getByRole("button", { name: "+ Recipient name" }).click();
  await expect(page.getByLabel("Preview")).toContainText("Invitation: synthetic kick-off");
  await page.getByRole("button", { name: "Save templates" }).click();
  await expect(page.getByText("Templates saved.")).toBeVisible();
  const put = be.st.templatesPut[0] as { key: string; value: { templates: { id: string; subject: string; scope: string }[] } };
  expect(put.key).toBe("outreach_templates");
  expect(put.value.templates.find((t) => t.id === "custom-email-invite")).toMatchObject({ scope: "custom", subject: "Invitation: synthetic kick-off" });
});

for (const theme of ["light", "dark"] as const) test(`Follow-up & Campaigns passes the contrast audit in ${theme}`, async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.addInitScript((t) => { try { localStorage.setItem("imds-theme", t); } catch { /* blocked */ } }, theme);
  for (const view of ["custom/whatsapp/auto", "custom/email/manual", "judgement/who", "custom/templates"]) {
    await page.goto("/follow-up#" + view);
    await expect(page.locator(".ob-body")).toBeVisible();
    await page.waitForTimeout(150);
    expect(await auditContrast(page), view).toEqual([]);
  }
});

test("Custom: pick recipients from the database — lists, supplier and role filters", async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.goto("/follow-up#custom/email/manual");
  await page.getByRole("button", { name: "Pick from database" }).click();
  const box = page.getByRole("dialog", { name: "Pick recipients from the database" });
  await box.getByRole("radio", { name: /Judgement follow-up/ }).click();
  await expect(box.getByText("rina@seals.example.invalid")).toBeVisible();
  await box.getByLabel("Supplier", { exact: true }).selectOption("PT Synthetic Seals");
  await box.getByLabel("One person per supplier").check();
  await box.getByRole("checkbox", { name: /Rina/ }).check();
  await box.getByRole("button", { name: /Add 1 recipient/ }).click();
  await expect(page.getByRole("list", { name: "Picked recipients" })).toContainText("Rina");
  // The list brings its {fields}: the Judgement values travel with the recipient.
  await page.getByLabel("Message", { exact: true }).fill("Hi {name}, parts {partNo} by {deadline}.");
  const fields = page.getByRole("group", { name: "Fill in the fields" });
  await expect(fields).toContainText("{partNo}"); await expect(fields).toContainText("all 1");
  await expect(fields).toContainText("0 of 1 · 1 missing");
  await fields.getByLabel("Text for {deadline}").fill("5 December");
  await expect(fields).toContainText("1 get your text");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Outlook draft" }).click()]);
  const eml = await (await dl.createReadStream()).toArray().then((c) => Buffer.concat(c).toString());
  const plain = Buffer.from((eml.split("Content-Type: text/plain; charset=UTF-8")[1] || "").split(/\r?\n\r?\n/)[1].replace(/\s+/g, ""), "base64").toString("utf8");
  expect(plain).toContain("SYN-0001, SYN-0003"); expect(plain).toContain("5 December");
});

test("Check before sending: a misspelt {field} blocks, one tap fixes it; delivery shows Sent ✓ and fixes a wrong number", async ({ page }) => {
  const be = stub(); await be.handle(page);
  page.on("dialog", (d) => void d.accept());
  await page.goto("/follow-up#custom/whatsapp/auto");
  await page.getByLabel(/WhatsApp numbers · one per line/).fill("Rina, 0812 3456 7890\nBudi, 0813 1111 2222");
  const text = page.getByLabel("Message", { exact: true });
  await text.fill("Hello {nmae}, please check.");
  const box = page.getByRole("group", { name: "Check before sending" });
  await expect(box).toContainText("Did you mean {name}?");
  await expect(page.getByRole("button", { name: /Blast now/ })).toBeDisabled();
  await box.getByRole("button", { name: "Fix: use {name}" }).click();
  await expect(text).toHaveValue("Hello {name}, please check.");
  await expect(box).toContainText("Looks good");
  await page.getByRole("button", { name: /Blast now · 2/ }).click();
  await confirmSend(page);
  const del = page.getByRole("region", { name: "Delivery of this send" });
  await expect(del).toContainText("1 sent · 1 not sent");
  await expect(del).toContainText("Delivered ✓✓");
  await expect(del).toContainText("Not on WhatsApp");
  await del.getByLabel("Correct number for Budi").fill("0813 9999 9999");
  await del.getByRole("button", { name: "Resend" }).click();
  await expect(page.getByText("Resent to Budi (0813 9999 9999).")).toBeVisible();
  const resend = be.st.posts.filter((p) => p.action === "quick-send").at(-1)!;
  expect(resend).toMatchObject({ mode: "now", urgent: true, recipients: [{ name: "Budi", address: "0813 9999 9999" }] });
});

test("Manual WhatsApp: copy, open the chat, then confirm it was sent", async ({ page, context }) => {
  const be = stub(); await be.handle(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/follow-up#custom/whatsapp/manual");
  await page.getByLabel(/WhatsApp numbers · one per line/).fill("Rina, 0812 3456 7890\nBudi, 0813 1111 2222");
  await page.getByLabel("Message", { exact: true }).fill("Hello {name}");
  await page.getByRole("button", { name: "Copy message for Rina" }).click();
  await expect(page.getByText("Message for Rina copied.")).toBeVisible();
  const link = page.getByRole("link", { name: "Open WhatsApp" }).first();
  await expect(link).toHaveAttribute("href", "https://wa.me/6281234567890?text=Hello%20Rina");
  await link.evaluate((a) => a.addEventListener("click", (e) => e.preventDefault()));
  await link.click();
  await page.getByRole("group", { name: "Did you press Send for Rina?" }).getByRole("button", { name: "Yes, sent" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 of 2 sent" })).toBeVisible();
  expect(be.st.posts).toEqual([]);
});

for (const theme of ["light", "dark"] as const) test(`Check, delivery and "did you press Send?" pass the contrast audit in ${theme}`, async ({ page }) => {
  const be = stub(); await be.handle(page);
  page.on("dialog", (d) => void d.accept());
  await page.addInitScript((t) => { try { localStorage.setItem("imds-theme", t); } catch { /* blocked */ } }, theme);
  await page.goto("/follow-up#custom/whatsapp/auto");
  await page.getByLabel(/WhatsApp numbers · one per line/).fill("Rina, 0812 3456 7890\nBudi, 0813 1111 2222\nOffice, 021 555 0123\nnot a number");
  await page.getByLabel("Message", { exact: true }).fill("Hello {nmae}");
  await expect(page.getByRole("group", { name: "Check before sending" })).toContainText("Did you mean");
  expect(await auditContrast(page), "check").toEqual([]);
  await page.getByLabel("Message", { exact: true }).fill("Hello {name}");
  await page.getByRole("button", { name: /Blast now · 3/ }).click();
  await confirmSend(page);
  await expect(page.getByRole("region", { name: "Delivery of this send" })).toContainText("Not on WhatsApp");
  expect(await auditContrast(page), "delivery").toEqual([]);
  await page.goto("/follow-up#custom/whatsapp/manual");
  await page.getByLabel(/WhatsApp numbers · one per line/).fill("Rina, 0812 3456 7890");
  await page.getByLabel("Text for {message}").fill("Mohon update IMDS.");
  const link = page.getByRole("link", { name: "Open WhatsApp" });
  await link.evaluate((a) => a.addEventListener("click", (e) => e.preventDefault()));
  await link.click();
  await expect(page.getByRole("group", { name: "Did you press Send for Rina?" })).toBeVisible();
  expect(await auditContrast(page), "confirm").toEqual([]);
});

test("Blast now asks first: who, from which number, when, and the first message as it will arrive", async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.goto("/follow-up#custom/whatsapp/auto");
  await page.getByLabel(/WhatsApp numbers · one per line/).fill("Rina, 0812 3456 7890");
  await page.getByLabel("Message", { exact: true }).fill("Selamat siang {name},\n\n[Tulis pesan Anda di sini]");
  await expect(page.getByRole("group", { name: "Check before sending" })).toContainText("Replace “[Tulis pesan Anda di sini]”");
  await expect(page.getByRole("button", { name: /Blast now/ })).toBeDisabled();
  await page.getByLabel("Message", { exact: true }).fill("Selamat siang {name},\n\nMohon update IMDS hari ini.");
  await page.getByRole("button", { name: /Blast now · 1/ }).click();
  const d = page.getByRole("dialog");
  await expect(d).toContainText("from WhatsApp 62812•••111");
  await expect(d.getByLabel("Message preview")).toHaveText("Selamat siang Rina,\n\nMohon update IMDS hari ini.");
  await d.getByRole("button", { name: "Cancel" }).click();
  expect(be.st.posts.filter((p) => p.action === "quick-send")).toEqual([]);
  await page.getByRole("button", { name: /Blast now · 1/ }).click();
  await confirmSend(page);
  await expect(page.getByRole("region", { name: "Delivery of this send" })).toBeVisible();
  expect(be.st.posts.filter((p) => p.action === "quick-send")).toHaveLength(1);
});

for (const theme of ["light", "dark"] as const) test(`Fields, picker and confirm pass the contrast audit in ${theme}`, async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.addInitScript((t) => { try { localStorage.setItem("imds-theme", t); } catch { /* blocked */ } }, theme);
  await page.goto("/follow-up#custom/whatsapp/auto");
  await page.getByLabel(/WhatsApp numbers · one per line/).fill("Rina, 0812 3456 7890");
  await page.getByLabel("Message", { exact: true }).fill("Hi {name}, by {deadline}");
  await expect(page.getByRole("group", { name: "Fill in the fields" })).toBeVisible();
  await page.getByRole("button", { name: "Pick from database" }).click();
  await expect(page.getByRole("dialog", { name: "Pick recipients from the database" }).getByText("Rina").first()).toBeVisible();
  expect(await auditContrast(page), "fields + picker").toEqual([]);
  await page.getByRole("dialog", { name: "Pick recipients from the database" }).getByRole("button", { name: "Close", exact: true }).first().click();
  await page.getByRole("group", { name: "Fill in the fields" }).getByLabel("Text for {deadline}").fill("Friday");
  await page.getByRole("button", { name: /Blast now · 1/ }).click();
  await expect(page.getByRole("dialog").getByLabel("Message preview")).toBeVisible();
  expect(await auditContrast(page), "confirm").toEqual([]);
});

test("Phone: the menu fits, the picker opens as a sheet, the send button stays in reach", async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/follow-up#custom/whatsapp/auto");
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Pick from database" }).click();
  const box = page.getByRole("dialog", { name: "Pick recipients from the database" });
  const r = await box.boundingBox(); expect(r && Math.round(r.x)).toBe(0); expect(r && Math.round(r.width)).toBe(390);
});

test("Follow-up inside the Tracker follows the Tracker's light / dark switch, not the phone's", async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/follow-up");
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-theme", "light");
    const f = document.createElement("iframe"); f.id = "fu-test"; f.src = "/embed/tracker-followup"; f.style.cssText = "width:390px;height:600px"; document.body.appendChild(f);
  });
  const frame = page.frameLocator("#fu-test");
  await expect(frame.locator("html")).toHaveAttribute("data-theme", "light");
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await expect(frame.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("#fu-test")).toHaveCSS("color-scheme", "dark");
});


test("Send test to me with the Custom template: asks for {message} first, then sends the test", async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.goto("/follow-up#custom/whatsapp/auto");
  await page.getByLabel("Your WhatsApp number (for the test)").fill("08152024992");
  await expect(page.getByRole("group", { name: "Check before sending" })).toContainText("Type the text for {message}");
  await expect(page.getByRole("button", { name: "Send test to me" })).toBeDisabled();
  await page.getByLabel("Text for {message}").fill("Tes kirim malam ini.");
  await page.getByRole("button", { name: "Send test to me" }).click();
  await expect(page.getByText(/^Test: 1 queued/)).toBeVisible();
  const t = be.st.posts.find((p) => p.action === "quick-send")!;
  expect(t).toMatchObject({ mode: "test", testTo: "08152024992" }); expect(String(t.body)).toContain("Tes kirim malam ini.");
});

test("Pick from database: every person and number, role chips, more filters, by-supplier view with company details", async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.goto("/follow-up#custom/whatsapp/manual");
  await page.getByRole("button", { name: "Pick from database" }).click();
  const box = page.getByRole("dialog", { name: "Pick recipients from the database" });
  await box.getByRole("radio", { name: /Supplier Directory/ }).click();
  // Both numbers in one cell, named as the cell says; the engineer's position; the president director.
  await expect(box.getByText("Aris", { exact: true })).toBeVisible(); await expect(box.getByText("Adi", { exact: true })).toBeVisible();
  await expect(box.getByText(/IMDS PIC 1 · Engineering - Development/)).toBeVisible();
  await box.getByRole("button", { name: /VP \/ President/ }).click();
  await expect(box.locator(".ob-people li")).toHaveCount(1); await expect(box.locator(".ob-people")).toContainText("Pres Synthetic");
  await box.getByRole("button", { name: /VP \/ President/ }).click();
  await box.getByText("More filters").click();
  await box.getByLabel("Supplier type").selectOption("DIRECT MATERIAL");
  await expect(box.getByText("Budi")).toBeVisible(); await expect(box.getByText("Aris", { exact: true })).toHaveCount(0);
  await box.getByLabel("Supplier type").selectOption("");
  await box.getByLabel("PUD buyer").selectOption("Puguh");
  await box.getByLabel("In the IMDS WA community").check();
  await box.getByRole("radio", { name: /By supplier/ }).click();
  await box.getByRole("button", { name: /PT Synthetic Seals/ }).click();
  await expect(box.getByText("Jl. Sintetis 1, Karawang")).toBeVisible();
  await expect(box.getByRole("button", { name: /PT Synthetic Seals/ })).toContainText("Karawang Suppliers · Japan · Buyer Puguh · WA community");
  await box.getByLabel("Select everyone at PT Synthetic Seals").check();
  await box.getByRole("button", { name: /Add 4 recipients/ }).click();
  await expect(page.getByRole("list", { name: "Picked recipients" }).getByRole("listitem")).toHaveCount(4);
});

for (const theme of ["light", "dark"] as const) test(`Detailed picker passes the contrast audit in ${theme}`, async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.addInitScript((t) => { try { localStorage.setItem("imds-theme", t); } catch { /* blocked */ } }, theme);
  await page.goto("/follow-up#custom/whatsapp/manual");
  await page.getByRole("button", { name: "Pick from database" }).click();
  const box = page.getByRole("dialog", { name: "Pick recipients from the database" });
  await box.getByRole("button", { name: /IMDS PIC/ }).click();
  await box.getByText("More filters").click();
  await box.getByRole("radio", { name: /By supplier/ }).click();
  await box.getByRole("button", { name: /PT Synthetic Seals/ }).click();
  await expect(box.getByText("Jl. Sintetis 1, Karawang")).toBeVisible();
  expect(await auditContrast(page), "picker").toEqual([]);
});

test("WhatsApp sender: a refused connection says why and what to do", async ({ page }) => {
  await page.route("**/api/comm", (r) => r.fulfill({ json: { role: "admin", provider: { mode: "relay", relays: [{ id: "r1", name: "WA Relay", createdAt: "2026-12-01T00:00:00Z", lastSeen: new Date().toISOString(), connected: false, number: "", sentToday: 0, dailyCap: 40, version: "2.2.0", qr: null, state: "error:440 other copy", host: "PC-SYN" }] }, campaigns: [], jobs: [] } }));
  await page.goto("/follow-up#custom/whatsapp/auto");
  await expect(page.getByRole("status").filter({ hasText: "open in another relay window or PC" })).toBeVisible();
  await expect(page.getByText(/Only one copy may use this WhatsApp link/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Show a new QR" }).first()).toBeVisible();
});

for (const theme of ["light", "dark"] as const) test(`Import a list (${theme}): pasted rows with and without numbers; supplier-only rows come from the database`, async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.addInitScript((t) => { try { localStorage.setItem("imds-theme", t); } catch { /* blocked */ } }, theme);
  await page.goto("/follow-up#custom/whatsapp/manual");
  await page.getByRole("button", { name: "Import list (Excel / CSV)" }).click();
  const box = page.getByRole("dialog", { name: "Import a list" });
  await box.getByLabel(/Or paste rows/).fill("Supplier\tPIC\tNo WA\nPT Synthetic Steel\tBudi\t0813 0000 0999\nPT Synthetic Seals\t\t\nUnknown Maker\t\t");
  await box.getByRole("button", { name: "Read pasted rows" }).click();
  await expect(box.getByRole("status")).toContainText("1 from the list");
  await expect(box.getByRole("status")).toContainText("1 from the database");
  await expect(box.getByRole("status")).toContainText("1 not found");
  await expect(box.getByLabel("Column No WA")).toHaveValue("phone");
  expect(await auditContrast(page), "import").toEqual([]);
  await box.getByRole("button", { name: "Add 2 recipients" }).click();
  const list = page.getByRole("list", { name: "Picked recipients" });
  await expect(list).toContainText("Budi"); await expect(list).toContainText("Rina");
});

for (const theme of ["light", "dark"] as const) test(`Import a list (${theme}): backup contacts get their own name, every number is checked`, async ({ page }) => {
  const be = stub(); await be.handle(page);
  await page.addInitScript((t) => { try { localStorage.setItem("imds-theme", t); } catch { /* blocked */ } }, theme);
  await page.goto("/follow-up#custom/whatsapp/manual");
  await page.getByRole("button", { name: "Import list (Excel / CSV)" }).click();
  const box = page.getByRole("dialog", { name: "Import a list" });
  await box.getByLabel(/Or paste rows/).fill("Supplier\tKontak utama\tWhatsApp\tCadangan (jabatan)\tWA cadangan\nPT Synthetic Steel\tBudi\t81300000999\tQA Manager\t+81300000998\nPT Synthetic Glass\tSari\t021 5550 0101\t\t");
  await box.getByRole("button", { name: "Read pasted rows" }).click();
  await expect(box.getByLabel("Column WA cadangan")).toHaveValue("phone2");
  const status = box.getByRole("status");
  await expect(status).toContainText("2 suppliers"); await expect(status).toContainText("1 backup");
  await expect(status).toContainText("1 number fixed"); await expect(status).toContainText("2 to check");
  const steel = box.getByRole("rowgroup").filter({ hasText: "PT Synthetic Steel" });
  await expect(steel).toContainText("Budi"); await expect(steel).toContainText("QA Manager");
  await expect(steel).toContainText("+6281300000999");
  expect(await auditContrast(page), "import checks").toEqual([]);
  await expect(box.getByRole("button", { name: "Add 1 recipient" })).toBeVisible();
  await steel.getByLabel("Number is right").check();
  await box.getByLabel("Number for Sari (row 3)").fill("0812 5550 0101");
  await box.getByRole("button", { name: "Add 3 recipients" }).click();
  const list = page.getByRole("list", { name: "Picked recipients" });
  await expect(list).toContainText("Sari"); await expect(list).toContainText("PT Synthetic Steel");
});

test("Import a list from an Excel file", async ({ page }) => {
  const be = stub(); await be.handle(page);
  const wb = new Workbook(); const ws = wb.addWorksheet("Targets");
  ws.addRow(["Daftar supplier AMEC"]); ws.addRow([]); ws.addRow(["No", "Nama Perusahaan", "Email PIC"]); ws.addRow([1, "PT Synthetic Steel", "budi@steel.example.invalid"]); ws.addRow([2, "PT Synthetic Seals", ""]);
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  await page.goto("/follow-up#custom/email/manual");
  await page.getByRole("button", { name: "Import list (Excel / CSV)" }).click();
  const box = page.getByRole("dialog", { name: "Import a list" });
  await box.getByLabel("Import file").setInputFiles({ name: "targets.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer });
  await expect(box.getByRole("status")).toContainText("1 from the list");
  await expect(box.getByRole("status")).toContainText("1 from the database");
  await box.getByRole("button", { name: "Add 2 recipients" }).click();
  await expect(page.getByRole("list", { name: "Picked recipients" })).toContainText("rina@seals.example.invalid");
});

test("Attachments: a file dragged onto the drop zone is accepted (not blocked by the page's drop guard)", async ({ page }) => {
  const be = stub(); await be.handle(page);
  // Synthetic drags cannot set dropEffect: record the last value the page assigns (zone: "copy"; page guard: "none").
  await page.addInitScript(() => { Object.defineProperty(DataTransfer.prototype, "dropEffect", { configurable: true, set(v: string) { (this as unknown as { __de: string }).__de = v; }, get() { return (this as unknown as { __de?: string }).__de || "none"; } }); });
  await page.goto("/follow-up#custom/whatsapp/auto");
  const zone = page.locator(".ob-drop[data-dropzone]").first();
  await expect(zone).toBeVisible();
  const effect = await zone.evaluate(async (el) => {
    const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], "photo.png", { type: "image/png" }));
    el.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
    const e = dt.dropEffect;
    el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    return e;
  });
  expect(effect).toBe("copy");
  await expect(page.getByRole("list", { name: "Attached files" })).toContainText("photo.png");
});
