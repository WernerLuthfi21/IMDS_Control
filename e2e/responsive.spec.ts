import { readFileSync } from "node:fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { trackerFixture } from "../components/tracker/fixture-data";
import { DEFAULT_CONFIG } from "../lib/followup/center";
import { stubJudgement } from "./judgement-stub";

// Every main page at phone, tablet and desktop widths: the page itself must never scroll sideways, and no visible
// control may stick out of the viewport (wide tables scroll inside their own container). SYNTHETIC fixture data.
const legacy = readFileSync("private/imds-tracker.html", "utf8").replace("  tryAutoReconnect();\n})();", () => "  tryAutoReconnect();\n" + readFileSync("private/whatsapp-core.js", "utf8") + "\n" + readFileSync("private/shared-master-sync.js", "utf8") + "\n})();")
  .replaceAll("__IMDS_USER_EMAIL__", "fixture@example.invalid").replaceAll("__IMDS_USER_INITIALS__", "FX").replaceAll("__IMDS_USER_ROLE__", "admin");

async function stubs(context: BrowserContext) {
  await context.route("**/*", async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== "http://localhost:3000") return route.abort();
    if (url.pathname === "/imds-tracker") return route.fulfill({ contentType: "text/html", body: legacy });
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/imds-master/tracker-data") return route.fulfill({ json: trackerFixture.snapshot });
    if (url.pathname === "/api/imds-master/settings") {
      const k = url.searchParams.get("key");
      if (k === "due_dates") { const { version, ...value } = trackerFixture.dueDates; return route.fulfill({ json: { version, value } }); }
      return route.fulfill({ json: { exists: true, version: 1, value: k === "followup_config" ? DEFAULT_CONFIG : null } });
    }
    if (url.pathname === "/api/imds-master/followups") return route.fulfill({ json: { configured: false, canDraft: true, lastSent: {}, role: "admin", me: "fixture@example.invalid" } });
    if (url.pathname === "/api/comm") return route.fulfill({ json: { role: "admin", me: "u1", can: { compose: true, approve: true, schedule: true, send: true, stop: true, audit: true, consent: true },
      templates: [{ id: "t1", name: "Training reminder with a fairly long template name", purpose: "training-invitation", channel: "email", archived_at: null, created_by: "u2" }],
      revisions: [{ id: "r1", templateId: "t1", rev: 1, language: "en", status: "approved", createdBy: "u2", createdAt: "2026-11-29T00:00:00Z", variables: [], content: { channel: "email", subject: "S", body: "B", format: "text" } }],
      campaigns: [], contacts: [{ id: "t-1", name: "Rina Kusumawardhani Prameswari", email: "rina.kusumawardhani.prameswari@example.invalid", attributes: {} }], consents: [], files: [], jobs: [],
      caps: { email: { maxFiles: 10, maxBytes: 1, mimes: [], note: "Up to 10 attachments." }, whatsapp: { maxFiles: 1, maxBytes: 1, mimes: [], note: "One media." } }, provider: { whatsapp: false, worker: false } } });
    return route.fulfill({ json: {} });
  });
  await stubJudgement(context);
}

async function overflow(page: Page): Promise<{ doc: number; out: string[] }> {
  for (let i = 0; ; i++) {
    try { return await measure(page); }
    catch (e) { if (i >= 3 || !/context was destroyed|navigat/i.test(String(e))) throw e; await page.waitForLoadState("networkidle").catch(() => {}); }
  }
}
async function measure(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth, out: string[] = [];
    const doc = document.documentElement.scrollWidth - vw;
    const scrollsX = (el: Element | null): boolean => { for (let e = el; e && e !== document.body; e = e.parentElement) { const s = getComputedStyle(e); if (/(auto|scroll|hidden|clip)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) return true; } return false; };
    document.querySelectorAll("button, a, input, select, textarea, h1, h2, h3, p, label, th, td, [role=tab]").forEach((el) => {
      const r = el.getBoundingClientRect(), st = getComputedStyle(el);
      if (!r.width || !r.height || st.visibility === "hidden" || st.display === "none" || el.closest("[aria-hidden=true],[hidden],dialog:not([open]),.sr-only")) return;
      if (r.right <= 0) return; // off-canvas navigation, closed
      if ((r.right > vw + 1 || r.left < -1) && !scrollsX(el.parentElement)) out.push(`${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : ""} "${(el.textContent || "").trim().slice(0, 30)}" ${Math.round(r.left)}–${Math.round(r.right)}`);
    });
    return { doc, out: [...new Set(out)].slice(0, 8) };
  });
}

const pages = [
  "/judgement/fixture", "/follow-up", "/settings", "/rules", "/supplier-precheck",
  ...["overview", "models", "suppliers", "followup", "check", "directory", "reports", "history", "settings"].map((v) => "/tracker-migration/fixture#" + v),
  ...["overview", "suppliers", "followup", "settings"].map((v) => "/imds-tracker#" + v),
];
const widths = [360, 390, 768, 1024, 1440];

for (const theme of ["light", "dark"] as const) for (const w of widths) test(`no sideways scroll at ${w}px (${theme})`, async ({ browser }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({ viewport: { width: w, height: w < 700 ? 800 : 900 }, colorScheme: theme });
  await context.addInitScript((t) => { try { localStorage.setItem("imds-theme", t); localStorage.setItem("imds-tracker-theme", t); } catch { /* blocked */ } }, theme);
  await stubs(context);
  const page = await context.newPage(), problems: string[] = [];
  for (const p of pages) {
    await page.goto(p); await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(400);
    const r = await overflow(page);
    if (r.doc > 1 || r.out.length) problems.push(`${p}: page +${r.doc}px ${r.out.join(" | ")}`);
  }
  await context.close();
  expect(problems).toEqual([]);
});

for (const w of [360, 768, 1280]) test(`open drawers, menus and tabs fit at ${w}px`, async ({ browser }, info) => {
  test.setTimeout(180_000);
  const context = await browser.newContext({ viewport: { width: w, height: 820 } });
  await stubs(context);
  const page = await context.newPage(), problems: string[] = [];
  const check = async (what: string) => { await page.waitForTimeout(300); const r = await overflow(page); if (r.doc > 1 || r.out.length) problems.push(`${what}: page +${r.doc}px ${r.out.join(" | ")}`); };
  await page.goto("/tracker-migration/fixture#suppliers");
  await page.getByRole("button", { name: "Fixture Seals", exact: true }).click();
  await check("supplier drawer");
  await page.getByRole("button", { name: /^Status of FIX-201/ }).click();
  await check("status menu");
  const menu = await page.getByRole("menu").boundingBox();
  if (!menu || menu.x < 0 || menu.x + menu.width > w + 1) problems.push("status menu outside the screen");
  await page.screenshot({ path: info.outputPath(`drawer-menu-${w}.png`) });
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  await page.goto("/tracker-migration/fixture#followup");
  for (const tab of ["Email", "WhatsApp"]) for (const mode of [/Manual/, /Automate/]) { await page.getByRole("tab", { name: tab, exact: true }).click(); await page.getByRole("radio", { name: mode }).click(); await check(`follow-up ${tab} ${mode.source}`); }
  await page.getByRole("tab", { name: "Templates", exact: true }).click(); await check("follow-up templates");
  await page.screenshot({ path: info.outputPath(`whatsapp-${w}.png`), fullPage: true });
  for (const view of ["custom/email/manual", "custom/email/auto", "custom/whatsapp/auto", "judgement/who", "custom/templates"]) { await page.goto("/follow-up#" + view); await page.locator(".ob-body").waitFor(); await check("follow-up & campaigns " + view); }
  await page.goto("/judgement/fixture"); await page.waitForLoadState("networkidle").catch(() => {}); await check("judgement");
  await context.close();
  expect(problems).toEqual([]);
});

// Judgement on laptops and tablets: the page itself never scrolls (only the case area does), and the card with its
// Confirm button is on screen without scrolling at common laptop sizes.
for (const [w, h, theme] of [[1440, 900, "light"], [1920, 1080, "dark"], [1280, 800, "light"], [1024, 768, "dark"]] as const) test(`Judgement fits ${w}×${h} (${theme})`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme });
  await context.addInitScript((t) => { try { localStorage.setItem("imds-theme", t); } catch { /* blocked */ } }, theme);
  await stubs(context);
  const page = await context.newPage();
  await page.goto("/judgement/fixture");
  await page.getByRole("button", { name: /^Confirm OK/ }).first().waitFor();
  for (const view of ["Judge", "All cases", "G-CATS Detail (TMA)"]) {
    await page.getByRole("tab", { name: view }).click(); await page.waitForTimeout(300);
    const m = await page.evaluate(() => ({ x: document.documentElement.scrollWidth - innerWidth, y: document.documentElement.scrollHeight - innerHeight }));
    expect(m, view).toEqual({ x: 0, y: 0 });
  }
  await page.getByRole("tab", { name: "Judge" }).click();
  if (h >= 900) { const b = (await page.getByRole("button", { name: /^Confirm OK/ }).first().boundingBox())!; expect(b.y + b.height).toBeLessThanOrEqual(h); }
  // Light theme: the sidebar follows the page (it stayed dark green before).
  const side = await page.evaluate(() => getComputedStyle(document.querySelector(".sidebar")!).backgroundColor);
  const body = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const lum = (c: string) => { const [r, g, b] = c.match(/\d+/g)!.map(Number); return (r + g + b) / 3; };
  if (theme === "light") expect(lum(side)).toBeGreaterThan(200); else expect(lum(side)).toBeLessThan(80);
  expect(Math.abs(lum(side) - lum(body)) < 60).toBe(true);
  await context.close();
});
