import { Workbook } from "exceljs";
import { readFileSync } from "node:fs";
import { expect, test, type BrowserContext } from "@playwright/test";
import { trackerFixture } from "../components/tracker/fixture-data";
import { auditContrast } from "./contrast";
import { DEFAULT_CONFIG } from "../lib/followup/center";

const legacySource = readFileSync("private/imds-tracker.html", "utf8");
const legacySync = readFileSync("private/whatsapp-core.js", "utf8") + "\n" + readFileSync("private/shared-master-sync.js", "utf8");
const anchor = "  tryAutoReconnect();\n})();";
const fixtureSource = legacySource.replace(anchor, () => "  tryAutoReconnect();\n" + legacySync + "\n})();")
  .replaceAll("__IMDS_USER_EMAIL__", "fixture@example.invalid")
  .replaceAll("__IMDS_USER_INITIALS__", "FX")
  .replaceAll("__IMDS_USER_ROLE__", "viewer");

// SYNTHETIC directory: example.invalid addresses and invented numbers. "Fixture Seal" is a look-alike name with its own contacts.
const fixtureDirectory = { entries: {
  "FIXTURE SEALS": { name: "Fixture Seals", code: "FIXTURE-SEALS", f: { pic1_name: "Rina", pic1_email: "rina@seals.example.invalid", pic1_phone: "0812-0000-1111", spv_email: "spv@seals.example.invalid", buyer: "Puguh" }, x: [{ name: "Always", email: "always@seals.example.invalid", role: "cc" }] },
  "FIXTURE SEAL": { name: "Fixture Seal", code: "FIXTURE-SEAL", f: { pic1_name: "Other", pic1_email: "other@seal.example.invalid", pic1_phone: "0813-9999-0000" } },
  "FIXTURE GEARS": { name: "Fixture Gears", code: "FIXTURE-GEARS", f: { staff_name: "Sari", staff_email: "staff@gears.example.invalid", staff_phone: "+62 815 0000 3333" } } }, buyers: {}, aliases: {} };

async function serveLegacyFixture(context: BrowserContext) {
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== "http://localhost:3000") return route.abort();
    if (url.pathname === "/imds-tracker") return route.fulfill({ contentType: "text/html", body: fixtureSource });
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (request.method() !== "GET") return route.fulfill({ status: 405, json: { error: "Fixture is read-only." } });
    if (url.pathname === "/api/imds-master/tracker-data") return route.fulfill({ json: trackerFixture.snapshot, headers: { ETag: '"fixture"' } });
    if (url.pathname === "/api/imds-master/settings" && url.searchParams.get("key") === "due_dates") {
      const { version, ...value } = trackerFixture.dueDates;
      return route.fulfill({ json: { version, value } });
    }
    if (url.pathname === "/api/imds-master/settings" && url.searchParams.get("key") === "directory") return route.fulfill({ json: { exists: true, version: 1, value: fixtureDirectory } });
    if (url.pathname === "/api/imds-master/settings") return route.fulfill({ json: { exists: true, version: 1, value: url.searchParams.get("key") === "followup_config" ? DEFAULT_CONFIG : null } });
    if (url.pathname === "/api/imds-master/followups") return route.fulfill({ json: { configured: false, canDraft: true, lastSent: {}, role: "viewer" } });
    if (url.pathname === "/api/imds-master/sync") return route.fulfill({ json: { configured: false } });
    return route.fulfill({ json: {} });
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`Tracker 9A compares Overview and Model Tracker in ${theme}`, async ({ page, context }, info) => {
    await serveLegacyFixture(context);
    await context.addInitScript(t => {
      localStorage.setItem("imds-theme", t);
      localStorage.setItem("imds-tracker-theme", t);
    }, theme);
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: theme });
    await page.setViewportSize({ width: 1440, height: 1000 });
    const reactErrors: string[] = [];
    page.on("pageerror", error => reactErrors.push(error.message));
    const legacy = await context.newPage();
    await legacy.emulateMedia({ reducedMotion: "reduce", colorScheme: theme });
    await legacy.setViewportSize({ width: 1440, height: 1000 });
    await legacy.goto("/imds-tracker#overview");
    await expect(legacy.locator(".kpi-value").first()).toHaveText("57%");
    const kpis = await legacy.locator(".kpi-value").allTextContents();
    const modelNames = await legacy.locator(".mcard-name").allTextContents();
    const priorityNames = await legacy.locator(".att-name").allTextContents();
    await legacy.screenshot({ path: info.outputPath(`legacy-overview-${theme}.png`), fullPage: true });

    await page.goto("/tracker-migration/fixture#overview");
    await expect(page.getByText("SYNTHETIC FIXTURE")).toBeVisible();
    await expect(page.locator(".trk-kpi > strong").first()).toHaveText("57%");
    expect(await page.locator(".trk-kpi > strong").allTextContents()).toEqual(kpis);
    expect(await page.locator(".trk-model-card .trk-model-name").allTextContents()).toEqual(modelNames);
    expect(await page.locator(".trk-attention-row .trk-link").allTextContents()).toEqual(priorityNames);
    expect(await auditContrast(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath(`react-overview-${theme}.png`), fullPage: true });

    await legacy.locator(".mcard").filter({ hasText: "SYNTH-01" }).click();
    await expect(legacy.locator(".detail-title")).toHaveText("SYNTH-01");
    const legacyBreakdown = await legacy.locator(".detail-list tbody tr th button").allTextContents();
    await legacy.screenshot({ path: info.outputPath(`legacy-models-${theme}.png`), fullPage: true });
    await page.locator(".trk-model-card").filter({ hasText: "SYNTH-01" }).click();
    await expect(page).toHaveURL(/#models$/);
    await expect(page.locator(".trk-model-detail-title")).toHaveText("SYNTH-01");
    expect(await page.locator(".trk-supplier-breakdown tbody tr th a").allTextContents()).toEqual(legacyBreakdown);
    expect(await auditContrast(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath(`react-models-${theme}.png`), fullPage: true });

    for (const width of [768, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (width === 390) await page.screenshot({ path: info.outputPath(`react-models-${theme}-mobile.png`), fullPage: true });
    }
    await page.getByRole("button", { name: "Show all models" }).click();
    await expect(page.getByRole("heading", { name: "All models" })).toBeVisible();
    expect(reactErrors).toEqual([]);
  });
}

test("legacy handoff applies the selected scope and opens the existing composer without sending", async ({ page, context }) => {
  await serveLegacyFixture(context);
  await page.goto("/imds-tracker?from=tracker-migration&model=SYNTH-01&status=rejected#suppliers");
  await expect(page.locator(".sup-link")).toHaveText(["Fixture Seals"]);
  await page.goto("/imds-tracker?from=tracker-migration&supplier=Fixture%20Seals&action=reminder#followup");
  // Follow-up is the same component as Follow-up & Campaigns, framed; the reminder opens Email · Manual for that supplier.
  await expect(page.locator("#fu-embed")).toHaveAttribute("src", /supplier=Fixture%20Seals#tracker\/email\/manual$/);
  const fu = page.frameLocator("#fu-embed");
  await expect(fu.getByRole("tab", { name: "Email", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(fu.getByRole("combobox", { name: "Supplier", exact: true })).toHaveValue("Fixture Seals");
});

for (const theme of ["light","dark"] as const) {
  test(`Tracker 9B supplier and directory workflows in ${theme}`, async ({page,context},info) => {
    await serveLegacyFixture(context);
    await context.addInitScript(t=>{localStorage.setItem("imds-theme",t);localStorage.setItem("imds-tracker-theme",t);},theme);
    await page.setViewportSize({width:1440,height:1000});
    await page.goto("/imds-tracker#suppliers");
    await expect(page.locator(".sup-link")).toHaveCount(3);
    const names = await page.locator(".sup-link").allTextContents();
    await page.screenshot({path:info.outputPath(`legacy-suppliers-${theme}.png`),fullPage:true});
    await page.goto("/tracker-migration/fixture#suppliers");
    const suppliers = page.getByRole("table",{name:"Supplier progress"});
    await expect(suppliers.getByRole("button")).toHaveText(names);
    await page.screenshot({path:info.outputPath(`react-suppliers-${theme}.png`),fullPage:true});
    await page.getByRole("button",{name:/^Rejected/}).click();
    await expect(suppliers.getByRole("button")).toHaveCount(1);
    await suppliers.getByRole("button",{name:"Fixture Seals"}).click();
    await expect(page.getByRole("dialog")).toContainText("FIX-201");
    await page.keyboard.press("Escape");
    await expect(suppliers.getByRole("button",{name:"Fixture Seals"})).toBeFocused();
    await page.goto("/tracker-migration/fixture#directory");
    await expect(page.getByRole("heading",{name:"Fixture Seals"})).toBeVisible();
    await page.getByRole("button",{name:"PUD buyers",exact:true}).click();
    await expect(page.getByRole("cell",{name:"Synthetic Buyer"})).toBeVisible();
    await page.getByRole("button",{name:"Tracker match",exact:true}).click();
    await expect(page.getByRole("row").filter({hasText:"Fixture Seals"})).toContainText("code");
    await page.screenshot({path:info.outputPath(`react-directory-${theme}.png`),fullPage:true});
    const backupPromise = page.waitForEvent("download");
    await page.getByRole("button",{name:"Download backup"}).click();
    const backup = await backupPromise;
    const json = JSON.parse(readFileSync((await backup.path())!,"utf8"));
    expect(json.entries["FIXTURE SEALS"].f.pic1_email).toBe("fixture@example.invalid");
    expect(json.app).toBe("imds-tracker-directory");
    const workbookPromise = page.waitForEvent("download");
    await page.getByRole("button",{name:"Export Excel"}).click();
    const workbook = new Workbook();
    await workbook.xlsx.readFile((await (await workbookPromise).path())!);
    expect(workbook.getWorksheet("Directory")?.getCell("C2").value).toBe("Synthetic Buyer");
    await page.setViewportSize({width:390,height:844});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
}

test("supplier mutations retain duplicate master IDs and require confirmation",async ({page,context})=>{
  await serveLegacyFixture(context);
  const calls: unknown[]=[];
  await page.route("**/api/imds-master/part-ops",route=>{
    calls.push(route.request().postDataJSON());
    return route.fulfill({json:{ok:true}});
  });
  await page.goto("/tracker-migration/fixture#suppliers");
  await page.getByRole("button",{name:"Fixture Seals",exact:true}).click();
  await page.getByRole("checkbox",{name:"Select FIX-201"}).check();
  await page.getByRole("button",{name:"Move to Check",exact:true}).click();
  const form=page.getByRole("dialog",{name:/Move to Check/});
  await form.getByRole("button",{name:"Cancel"}).click();
  expect(calls).toHaveLength(0);
  await page.getByRole("button",{name:"Move to Check",exact:true}).click();
  await form.getByRole("button",{name:"Move to Check"}).click();
  await expect.poll(()=>calls.length).toBe(1);
  expect(calls[0]).toEqual({action:"to-check",ids:trackerFixture.snapshot.rows.slice(2,4).map(r=>r.id),reason:"Supplier says this part is not theirs"});
});

test("directory keeps manually edited contacts through workbook import and backup restore", async ({page,context})=>{
  await serveLegacyFixture(context);
  await page.goto("/tracker-migration/fixture#directory");
  await page.getByRole("button",{name:"Edit contact details"}).click();
  const editor=page.getByRole("dialog");
  await editor.getByRole("group",{name:"IMDS PIC 1",exact:true}).getByLabel("Email",{exact:true}).fill("manual@example.invalid");
  await editor.getByRole("button",{name:"Save contact details"}).click();
  await expect(page.getByText("manual@example.invalid",{exact:true})).toBeVisible();
  const workbook=new Workbook();
  const sheet=workbook.addWorksheet("ALL SUPPLIER");
  sheet.addRows([["","","","PIC IMDS"],["Company name","Vendor code","President Director Name","Name","Position","Email","Phone"],["Fixture Seals","FIXTURE-SEALS","Sample Director","Imported PIC","Engineer","import@example.invalid",""]]);
  await page.getByText("Import / update files",{exact:true}).click();
  await page.getByLabel("Supplier database or PUD buyer list").setInputFiles({name:"source.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:Buffer.from(await workbook.xlsx.writeBuffer())});
  await expect(page.getByRole("status").filter({hasText:"Imported source.xlsx"})).toBeVisible();
  const backupEvent=page.waitForEvent("download");
  await page.getByRole("button",{name:"Download backup"}).click();
  const file=await backupEvent;
  const path=(await file.path())!;
  const backup=JSON.parse(readFileSync(path,"utf8"));
  expect(backup.entries["FIXTURE SEALS"].f).toMatchObject({pic1_email:"manual@example.invalid",pic1_name:"Imported PIC",pd_name:"Sample Director"});
  expect(backup.entries["FIXTURE SEALS"].m.pic1_email).toBe(1);
  await page.getByLabel("Restore backup / update file").setInputFiles({name:"backup.json",mimeType:"application/json",buffer:readFileSync(path)});
  await page.getByRole("button",{name:"Replace",exact:true}).click();
  await expect(page.getByText("Directory updated.",{exact:true})).toBeVisible();
});

for(const theme of ["light","dark"] as const){
  test(`Tracker 9C compares Check and Reports in ${theme}`,async({page,context},info)=>{
    await serveLegacyFixture(context);
    await context.addInitScript(t=>{localStorage.setItem("imds-theme",t);localStorage.setItem("imds-tracker-theme",t);},theme);
    await page.setViewportSize({width:1440,height:1000});
    await page.goto("/imds-tracker#check");
    await expect(page.locator(".ck-id").first()).toContainText("FIX-203");
    await page.screenshot({path:info.outputPath(`legacy-check-${theme}.png`),fullPage:true});
    await page.goto("/imds-tracker#reports");
    await expect(page.locator("#validation-sub")).toContainText("10 source rows");
    const summary=await page.locator("#validation-sub").innerText();
    await page.screenshot({path:info.outputPath(`legacy-reports-${theme}.png`),fullPage:true});
    await page.goto("/tracker-migration/fixture#check");
    await expect(page.getByRole("heading",{name:"FIX-203"})).toBeVisible();
    await page.screenshot({path:info.outputPath(`react-check-${theme}.png`),fullPage:true});
    await page.getByRole("button",{name:/Stop run log/}).click();
    await expect(page.getByRole("table",{name:"Stop run log, newest first"})).toContainText("FIX-303");
    await page.goto("/tracker-migration/fixture#reports");
    await expect(page.getByText(summary,{exact:true})).toBeVisible();
    await page.getByText(/duplicate part groups/).click();
    await expect(page.getByText(/FIX-201 · 2 source rows/)).toBeVisible();
    await page.screenshot({path:info.outputPath(`react-reports-${theme}.png`),fullPage:true});
    await page.getByLabel("Priority suppliers listed").selectOption("50");
    await page.reload();
    await expect(page.getByLabel("Priority suppliers listed")).toHaveValue("50");
  });
}

for(const theme of ["light","dark"] as const){
  test(`Tracker 9D history and model settings in ${theme}`,async({page,context},info)=>{
    await serveLegacyFixture(context);
    await context.addInitScript(t=>{localStorage.setItem("imds-theme",t);localStorage.setItem("imds-tracker-theme",t);},theme);
    await page.setViewportSize({width:1440,height:1000});
    await page.goto("/tracker-migration/fixture#history");
    const recaps=page.getByRole("table",{name:"Saved recaps, newest first"});
    await expect(recaps).toContainText("57%");
    await page.getByRole("button",{name:"Save recap now"}).click();
    await expect(recaps).toContainText("Manual");
    await page.reload();
    await expect(recaps).toContainText("Manual");
    await page.screenshot({path:info.outputPath(`react-history-${theme}.png`),fullPage:true});
    await page.goto("/tracker-migration/fixture#settings");
    await page.getByRole("tab",{name:/Models & deadlines/}).click();
    await page.getByLabel("Show SYNTH-01 in the dashboard").uncheck();
    await page.screenshot({path:info.outputPath(`react-settings-${theme}.png`),fullPage:true});
    await page.goto("/tracker-migration/fixture#models");
    await expect(page.locator(".trk-model-tile").filter({hasText:"SYNTH-01"})).toHaveCount(0);
  });
}

for(const theme of ["light","dark"] as const){
  test(`Tracker 9E configuration, supplier preview and attachment library in ${theme}`,async({page,context},info)=>{
    await serveLegacyFixture(context);
    await context.addInitScript(t=>{localStorage.setItem("imds-theme",t);localStorage.setItem("imds-tracker-theme",t);},theme);
    await page.setViewportSize({width:1440,height:1000});
    await page.goto("/tracker-migration/fixture#followup");
    await page.getByRole("tab",{name:"Email",exact:true}).click();
    await page.getByRole("combobox",{name:"Supplier",exact:true}).selectOption("Fixture Seals");
    await expect(page.getByRole("heading",{name:"Message preview"})).toBeVisible();
    await page.getByRole("tab",{name:"Templates",exact:true}).click();
    await page.getByLabel("Subject",{exact:true}).fill("Synthetic request {supplier}");
    await page.getByRole("button",{name:"Save templates"}).click();
    await expect(page.getByText("Templates saved.")).toBeVisible();
    await page.getByRole("tab",{name:"Email",exact:true}).click();
    await page.getByRole("radio",{name:/Automate/}).click();
    await page.getByRole("button",{name:"+ New automation"}).click();
    const editor=page.getByRole("region",{name:"Automation editor"});
    await editor.getByRole("textbox",{name:"Name",exact:true}).fill("Synthetic schedule");
    await expect(editor.getByLabel("Switched on")).not.toBeChecked();
    await editor.getByRole("button",{name:"Save",exact:true}).click();
    await expect(page.getByRole("region",{name:"Your automations"}).getByText("Synthetic schedule",{exact:true})).toBeVisible();
    await page.getByLabel("Attach files").setInputFiles({name:"synthetic.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4 synthetic")});
    await expect(page.getByRole("list").getByText("synthetic.pdf",{exact:true})).toBeVisible();
    await page.getByRole("tab",{name:"Templates",exact:true}).click();
    await expect(page.getByLabel("Subject",{exact:true})).toHaveValue("Synthetic request {supplier}");
    await page.screenshot({path:info.outputPath(`react-templates-${theme}.png`),fullPage:true});
  });
}

test("Reports downloads the executive and supplier PDFs from React",async({page,context},info)=>{
  await serveLegacyFixture(context);
  const originalLibs=process.env.TRACKER_PDF_COMPARISON_LIBS;
  if(originalLibs){
    for(const [url,file] of [["**/jspdf.umd.min.js","jspdf.js"],["**/jspdf.plugin.autotable.min.js","autotable.js"]]){
      await context.route(url,route=>route.fulfill({contentType:"application/javascript",body:readFileSync(originalLibs+"/"+file)}));
    }
    await page.goto("/imds-tracker#reports");
    await expect(page.locator("#validation-sub")).toContainText("10 source rows");
    await page.locator("#r-supplier").selectOption("Fixture Seals");
    for(const [kind,selector] of [["executive","pdf-summary"],["supplier","report-supplier-pdf"]]){
      const ready=page.waitForEvent("download");
      await page.locator('#view-reports [data-action="'+selector+'"]').click();
      await (await ready).saveAs(info.outputPath("legacy-"+kind+".pdf"));
    }
  }
  await page.goto("/tracker-migration/fixture#reports");
  await page.getByRole("combobox",{name:"Supplier",exact:true}).selectOption("Fixture Seals");
  for(const kind of ["executive","supplier"]){
    const ready=page.waitForEvent("download",{timeout:15000});
    await page.getByRole("button",{name:"Download "+kind+" PDF"}).click();
    const result=await ready;
    const path=info.outputPath("react-"+kind+".pdf");
    await result.saveAs(path);
    expect(readFileSync(path).subarray(0,5).toString()).toBe("%PDF-");
  }
});

test("supplier drawer: status menu, Actions menu, due dates and Excel are native", async ({ page, context }, info) => {
  await serveLegacyFixture(context);
  const ops: Record<string, unknown>[] = [], puts: Record<string, unknown>[] = [];
  await page.route("**/api/imds-master/part-ops", route => { ops.push(route.request().postDataJSON()); return route.fulfill({ json: { updated: 2 } }); });
  await page.route("**/api/imds-master/settings", route => {
    if (route.request().method() === "PUT") { puts.push(route.request().postDataJSON()); return route.fulfill({ json: { version: 2 } }); }
    return route.fallback();
  });
  const seals = trackerFixture.snapshot.rows.slice(2, 4).map(r => r.id);
  await page.goto("/tracker-migration/fixture#suppliers");
  await page.getByRole("button", { name: "Fixture Seals", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Fixture Seals" });
  // Status menu: one consolidated part = both master IDs.
  await drawer.getByRole("button", { name: /^Status of FIX-201/ }).click();
  const menu = page.getByRole("menu", { name: "Status of FIX-201" });
  await expect(menu.getByRole("menuitem")).toHaveText([/Not Submitted Yet/, /Working/, /Accepted \(Submitted\)/, /Rejected/]);
  await page.screenshot({ path: info.outputPath("react-drawer-status-menu.png") });
  await menu.getByRole("menuitem", { name: /Working/ }).click();
  await expect.poll(() => ops.length).toBe(1);
  expect(ops[0]).toEqual({ action: "set-status", ids: seals, status: "WORKING" });
  await expect(drawer.getByRole("status")).toContainText("Working");
  // Actions menu: renumber is one master row at a time; Escape returns focus.
  const actions = drawer.getByRole("button", { name: "More actions for FIX-201" });
  await actions.click();
  await expect(page.getByRole("menuitem", { name: /Change part number/ })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(actions).toBeFocused();
  await expect(drawer).toBeVisible();
  // Stop run from the row menu opens the confirmation; cancelling sends nothing.
  await actions.click();
  await page.getByRole("menuitem", { name: /Stop run/ }).click();
  await page.getByRole("dialog", { name: /Stop run/ }).getByRole("button", { name: "Cancel" }).click();
  expect(ops).toHaveLength(1);
  // Supplier due date → Apply to all parts of the model.
  await drawer.getByRole("button", { name: /Apply to all 1 part/ }).click();
  await expect.poll(() => ops.length).toBe(2);
  expect(ops[1]).toEqual({ action: "set-target", ids: seals, date: trackerFixture.dueDates.models["SYNTH-01"] });
  await drawer.getByLabel("Supplier due date for SYNTH-01").fill("2026-12-20");
  await drawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => puts.length).toBe(1);
  expect(puts[0]).toMatchObject({ key: "due_dates", baseVersion: trackerFixture.dueDates.version, value: { suppliers: { "Fixture Seals|SYNTH-01": "2026-12-20" } } });
  // Export Excel: same sheet, header and rows as the legacy export.
  const [download] = await Promise.all([page.waitForEvent("download"), drawer.getByRole("button", { name: "Export Excel" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^IMDS_Fixture_Seals_\d{4}-\d{2}-\d{2}\.xlsx$/);
  const wb = new Workbook(); await wb.xlsx.readFile(await download.path());
  const ws = wb.getWorksheet("Part list")!;
  expect(ws.getRow(1).getCell(1).value).toBe("Fixture Seals (FIXTURE-SEALS)");
  expect((ws.getRow(4).values as unknown[]).slice(1)).toEqual(["NO.", "MODEL", "PART NO.", "PART NAME", "PART STATUS", "STATUS GROUP", "TARGET DATE", "SUPPLIER PLAN DATE", "ID / VER", "STATUS DATE", "COMMENT", "SUPPLIER PLANNED SUBMISSION DATE (FILL IN)"]);
  expect(ws.getRow(5).getCell(3).value).toBe("FIX-201");
  expect(ws.getRow(5).getCell(6).value).toBe("REJECTED");
  // Search ignores dashes.
  await drawer.getByLabel("Find a part number or name").fill("fix201");
  await expect(drawer.getByRole("row", { name: /FIX-201/ })).toBeVisible();
});

test("native composer: recipients, scope and attachments of the chosen supplier only; test send and Outlook draft", async ({ page, context }) => {
  await serveLegacyFixture(context);
  const posts: Record<string, unknown>[] = [];
  await page.route("**/api/imds-master/followups", route => {
    if (route.request().method() !== "POST") return route.fallback();
    const b = route.request().postDataJSON(); posts.push(b);
    if (b.mode === "draft") return route.fulfill({ json: { draft: true, fileName: "IMDS_Fixture_Seals.eml", eml: Buffer.from("To: x\r\n\r\nbody").toString("base64"), to: b.to, cc: b.cc, attachments: ["a.pdf"] } });
    return route.fulfill({ status: 202, json: { sent: true, handedOff: true, to: b.to, test: b.test, attachments: [] } });
  });
  await page.goto("/tracker-migration/fixture#followup");
  await page.getByRole("tab", { name: "Email", exact: true }).click();
  const compose = page.getByRole("region", { name: "Compose e-mail" });
  await compose.getByRole("combobox", { name: "Supplier", exact: true }).selectOption("Fixture Seals");
  await expect(compose.locator(".trk-recipients dd").first()).toHaveText("rina@seals.example.invalid");
  await compose.getByLabel("PUD buyer").check();
  await compose.getByLabel("Middle management").check();
  const cc = compose.locator(".trk-recipients dd").nth(1);
  await expect(cc).toContainText("always@seals.example.invalid");
  await expect(cc).toContainText("spv@seals.example.invalid");
  await expect(cc).toContainText("wahyu.bakhtiar@toyota.co.id");
  await expect(cc).not.toContainText("seal.example.invalid");
  await compose.getByLabel("Draft subject").fill("Seals only");
  await compose.getByRole("button", { name: "Send test" }).click();
  await expect.poll(() => posts.length).toBe(1);
  const t = posts[0] as { to: string[]; cc: string[]; partIds: string[]; supplierName: string; test: boolean; testTo: string; subject: string; supplierPdf: { base64: string } };
  expect(t).toMatchObject({ supplierName: "Fixture Seals", to: ["rina@seals.example.invalid"], test: true, testTo: "fixture@example.invalid", subject: "Seals only" });
  expect(t.partIds).toEqual(trackerFixture.snapshot.rows.slice(2, 4).map(r => r.id).sort());
  expect(Buffer.from(t.supplierPdf.base64, "base64").subarray(0, 4).toString("latin1")).toBe("%PDF");
  await expect(compose.getByRole("status").last()).toContainText("handed off to the flow (HTTP 202)");
  // Switching supplier does not carry the Seals edit or recipients.
  await compose.getByRole("combobox", { name: "Supplier", exact: true }).selectOption("Fixture Fasteners");
  await expect(compose.getByLabel("Draft subject")).not.toHaveValue("Seals only");
  await compose.getByRole("radio", { name: "Outlook draft" }).click();
  await expect(compose.getByRole("button", { name: "Download Outlook draft" })).toBeDisabled();
  await compose.getByRole("combobox", { name: "Supplier", exact: true }).selectOption("Fixture Seals");
  await expect(compose.getByLabel("Draft subject")).toHaveValue("Seals only");
  const [dl] = await Promise.all([page.waitForEvent("download"), compose.getByRole("button", { name: "Download Outlook draft" }).click()]);
  expect(dl.suggestedFilename()).toBe("IMDS_Fixture_Seals.eml");
  expect(posts[1]).toMatchObject({ mode: "draft", supplierName: "Fixture Seals" });
  await expect(compose.getByRole("radio", { name: "Send to supplier" })).toBeDisabled();
});

test("WhatsApp blast: Directory numbers, one by one, log never claims delivery", async ({ page, context }, info) => {
  await serveLegacyFixture(context);
  const logs: Record<string, unknown>[] = [];
  await page.route("**/api/imds-master/followups/whatsapp", route => {
    if (route.request().method() === "POST") { logs.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true, at: "2026-11-29T05:00:00Z" } }); }
    return route.fulfill({ json: { last: {} } });
  });
  await page.addInitScript(() => { (window as unknown as { __opened: string[] }).__opened = []; window.open = ((u: string) => { (window as unknown as { __opened: string[] }).__opened.push(u); return {} as Window; }) as typeof window.open; });
  await page.goto("/tracker-migration/fixture#followup");
  await page.getByRole("tab", { name: "WhatsApp", exact: true }).click();
  const wa = page.getByRole("region", { name: "WhatsApp blast" });
  const table = wa.getByRole("table", { name: "WhatsApp recipients" });
  await wa.getByLabel("Parts to include").selectOption("notdone");
  await expect(table.getByRole("row", { name: /Fixture Seals/ })).toContainText("+62 812-0000-1111");
  await expect(table.getByRole("row", { name: /Fixture Gears/ })).toContainText("fallback");
  await expect(table.getByRole("row", { name: /Fixture Fasteners/ })).toContainText("No WhatsApp number");
  await expect(wa.getByRole("button", { name: /^Start/ })).toBeDisabled();
  await wa.getByLabel(/work contacts who expect IMDS messages/).check();
  await page.screenshot({ path: info.outputPath("react-whatsapp.png"), fullPage: true });
  await wa.getByRole("button", { name: /^Start · 2/ }).click();
  const run = page.getByRole("region", { name: "WhatsApp blast in progress" });
  await expect(run.getByRole("heading")).toContainText("Fixture Gears");
  await page.keyboard.press("o");
  await page.keyboard.press("s");
  await expect(run.getByRole("heading")).toContainText("Fixture Seals");
  await page.keyboard.press("k");
  await expect(run.getByRole("heading")).toContainText("Finished");
  const opened = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);
  expect(opened).toHaveLength(1);
  expect(opened[0]).toMatch(/^https:\/\/web\.whatsapp\.com\/send\?phone=6281500003333&text=/);
  expect(decodeURIComponent(opened[0])).toContain("FIX-102");
  expect(decodeURIComponent(opened[0])).not.toContain("FIX-201");
  expect(logs.map(l => [l.status, l.supplierName, l.recipient])).toEqual([["WA_OPENED", "Fixture Gears", "Sari · +62815•••333"], ["WA_SENT", "Fixture Gears", "Sari · +62815•••333"], ["WA_SKIPPED", "Fixture Seals", "Rina · +62812•••111"]]);
});

test("legacy Tracker: Follow-up is the same hub (one system), with the Tracker's data", async ({ page, context }) => {
  await serveLegacyFixture(context);
  await page.goto("/imds-tracker#followup");
  const fu = page.frameLocator("#fu-embed");
  for (const label of ["Who needs follow-up", "Email", "WhatsApp", "Templates"]) await expect(fu.getByRole("tab", { name: label, exact: true })).toBeVisible();
  await fu.getByRole("tab", { name: "WhatsApp", exact: true }).click();
  await fu.getByRole("radio", { name: /Automate/ }).click();
  await expect(fu.getByRole("radio", { name: "Blast a selection now" })).toBeVisible();
  await fu.getByRole("tab", { name: "Email", exact: true }).click();
  await expect(fu.getByRole("region", { name: "Your automations" })).toBeVisible();
  const h = await page.locator("#fu-embed").evaluate((el) => (el as HTMLIFrameElement).getBoundingClientRect().height);
  expect(h).toBeGreaterThan(400);
});

for (const theme of ["light", "dark"] as const) test(`Tracker PDF settings (${theme}): team progress rule and model choice come from the server; changes are saved for the team`, async ({ page, context }) => {
  await serveLegacyFixture(context);
  await context.addInitScript(t => { localStorage.setItem("imds-theme", t); localStorage.setItem("imds-tracker-theme", t); }, theme);
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: theme }); // no mid-transition colours in the audit
  const puts: unknown[] = [];
  // The team's saved settings: count TMMIN Working too.
  await context.route("**/api/imds-master/pdf-settings", async route => {
    if (route.request().method() === "PUT") { puts.push(route.request().postDataJSON()); return route.fulfill({ json: { settings: { ...route.request().postDataJSON(), at: "2099-01-01T00:00:00Z" } } }); }
    return route.fulfill({ json: { settings: { models: {}, working: true, opts: {}, at: "2026-12-01T07:00:00Z", by: "werner" } } });
  });
  await page.goto("/imds-tracker#overview");
  await expect(page.locator(".kpi-value").first()).not.toHaveText("57%"); // Accepted + Working counted
  const withWorking = await page.locator(".kpi-value").first().textContent();
  await page.goto("/imds-tracker#settings");
  const onlyAccepted = page.getByRole("button", { name: "Accepted only" });
  await expect(page.getByRole("button", { name: "Accepted + TMMIN Working" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(400);
  expect(await auditContrast(page)).toEqual([]);
  await onlyAccepted.click();
  await expect(onlyAccepted).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => puts.length).toBeGreaterThan(0);
  expect(puts.at(-1)).toMatchObject({ working: false });
  await page.goto("/imds-tracker#overview");
  await expect(page.locator(".kpi-value").first()).toHaveText("57%");
  expect(withWorking).not.toBe("57%");
});
