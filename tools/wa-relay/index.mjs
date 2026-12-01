// IMDS WA Relay — WhatsApp sender for the IMDS web app (Follow-up & Campaigns).
// Links a dedicated WhatsApp number by QR (like WhatsApp Web), then asks the web app for the next approved, consented
// message, sends it with human-like pacing, and reports the result. Consent, opt-out, approval, quiet hours, files and
// caps are checked by the web app right before it hands a message over.
// Unofficial client (Baileys): WhatsApp may restrict numbers that send automated messages. Use a dedicated number,
// keep the limits low, message only people who agreed.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import os from "node:os";
const VERSION = "2.4.0";
const PROTO = 2; // claim → download files → confirm "sending" → send (a lost claim answer goes back to the queue)

const dir = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const DRY = process.argv.includes("--dry-run");
const ONCE = process.argv.includes("--once");

// ---- configuration (.env next to this file) ----
const envFile = path.join(dir, ".env");
for (const line of (fs.existsSync(envFile) ? fs.readFileSync(envFile, "utf8") : "").split(/\r?\n/)) {
  const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const E = process.env;
const cfg = {
  url: (E.IMDS_URL || "https://imds-gcats-control.vercel.app").replace(/\/$/, ""), token: E.RELAY_TOKEN || "",
  dailyCap: Math.min(60, Number(E.DAILY_CAP || 60)), minDelay: Number(E.MIN_DELAY_SECONDS || 25), maxDelay: Number(E.MAX_DELAY_SECONDS || 75),
  hours: (E.WORK_HOURS || "08-17").split("-").map(Number), tz: E.TIMEZONE || "Asia/Jakarta", poll: Number(E.POLL_SECONDS || 60),
};
if (!cfg.token || cfg.token.length < 24) { console.error("Set RELAY_TOKEN in tools/wa-relay/.env (same as COMM_WA_RELAY_TOKEN in Vercel, at least 24 characters)."); process.exit(1); }

// Baileys / libsignal print "Bad MAC" / "failed to decrypt" for messages from the phone's own other devices. They are
// harmless (nothing is lost for sending) but look like failures, so they are counted instead of printed.
let noise = 0;
const NOISE = /^(Failed to decrypt message|Session error|Closing (open )?session|Closing stale|Decrypted message with closed session|Removing old closed session)/;
for (const k of ["log", "error", "warn", "info"]) { const orig = console[k].bind(console); console[k] = (...a) => { if (typeof a[0] === "string" && NOISE.test(a[0])) { noise++; return; } orig(...a); }; }
const log = (...a) => console.log(new Date().toLocaleString("en-GB", { timeZone: cfg.tz }), "·", ...a);
// Never die silently: log it; a crash exits so the start window's loop restarts the bot after 10 s.
process.on("unhandledRejection", (e) => log("unexpected:", e?.message || e));
process.on("uncaughtException", (e) => { log("crashed:", e?.message || e, "— restarting"); process.exit(1); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const localHour = () => Number(new Intl.DateTimeFormat("en-GB", { timeZone: cfg.tz, hour: "2-digit", hourCycle: "h23" }).format(new Date()));
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: cfg.tz }).format(new Date());
// v2: the web app decides the sending hours (Sender settings); outside them it only hands over "send right away"
// messages and tests. The .env values are a fallback until the first heartbeat answers.
void localHour;
const mask = (n) => "+" + String(n).slice(0, 5) + "•••";

// ---- one bot per PC: a second copy (an old window, a double start) fights over the same WhatsApp link ----
const lockFile = path.join(dir, "relay.lock");
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
function takeLock() {
  try {
    const [pid, at] = fs.readFileSync(lockFile, "utf8").split(" ").map(Number);
    const fresh = Date.now() - at < 90_000, ours = pid === process.pid || String(pid) === E.IMDS_RELAY_PARENT;
    if (pid && !ours && fresh && alive(pid)) { log(`Another copy of the relay is already running (process ${pid}). Close the other "IMDS WA Relay" window; this one retries in a moment.`); process.exit(5); }
  } catch { /* no lock yet */ }
  fs.writeFileSync(lockFile, process.pid + " " + Date.now());
}
if (!ONCE) { takeLock(); setInterval(() => { try { fs.writeFileSync(lockFile, process.pid + " " + Date.now()); } catch { /* read-only */ } }, 30_000).unref(); }
process.on("exit", () => { try { if (fs.readFileSync(lockFile, "utf8").startsWith(process.pid + " ")) fs.rmSync(lockFile); } catch { /* gone */ } });

// ---- daily counter survives restarts ----
const stateFile = path.join(dir, "state.json");
let state = { day: today(), sent: 0 };
try { const s = JSON.parse(fs.readFileSync(stateFile, "utf8")); if (s.day === today()) state = s; } catch { /* first run */ }
const bump = () => { if (state.day !== today()) state = { day: today(), sent: 0 }; state.sent++; fs.writeFileSync(stateFile, JSON.stringify(state)); };

// ---- web app API ----
async function api(action, body = {}) {
  const r = await fetch(cfg.url + "/api/comm/relay", { method: "POST", headers: { Authorization: "Bearer " + cfg.token, "Content-Type": "application/json" }, body: JSON.stringify({ action, ...body }), signal: AbortSignal.timeout(90_000) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { log("This relay was removed on Follow-up & Campaigns (or the token is wrong). Stopping."); process.exit(3); }
  if (!r.ok) throw new Error(`${action}: ${j.error || "HTTP " + r.status}`);
  return j;
}

// ---- WhatsApp connection ----
let sock = null, connected = false, myNumber = "", relayState = "starting";
const authDir = path.join(dir, "auth");
function resetAuth() { try { fs.rmSync(authDir, { recursive: true, force: true }); } catch (e) { log("could not clear the old WhatsApp link:", e.message); } }
// Exactly one live socket: every connect() starts a new generation, events of older sockets are ignored, and only one
// reconnect is ever pending. (Two sockets on one link replace each other forever and no QR ever settles.)
let gen = 0, retry = null, fails = 0;
const timeout = (p, ms) => Promise.race([p, sleep(ms)]);
function closeSocket() { const old = sock; sock = null; gen++; try { old?.end?.(undefined); } catch { /* closed */ } }
function scheduleConnect(ms) { if (retry) clearTimeout(retry); retry = setTimeout(() => { retry = null; void connect().catch((e) => { log("connect:", e?.message || e); scheduleConnect(30_000); }); }, ms); }
const registered = () => { try { return JSON.parse(fs.readFileSync(path.join(authDir, "creds.json"), "utf8")).registered === true; } catch { return false; } };
// Since 2026 WhatsApp refuses new links that announce themselves as a plain web client (Platform.WEB): the socket
// closes with 405 "Connection Failure" before any QR. Announce the macOS desktop app instead, as other Baileys users
// do. The installed library is patched on disk once (idempotent), before it is loaded, so no reinstall is needed.
function patchBaileys() {
  try {
    const f = path.join(path.dirname(require.resolve("baileys/package.json")), "lib", "Utils", "validate-connection.js");
    const src = fs.readFileSync(f, "utf8");
    if (src.includes("UserAgent.Platform.WEB,")) { fs.writeFileSync(f, src.replace("UserAgent.Platform.WEB,", "UserAgent.Platform.MACOS,")); log("WhatsApp client type updated (fixes 405 Connection Failure)."); }
  } catch (e) { log("could not update the WhatsApp client type:", e.message); }
}
// WhatsApp also refuses old client versions. Use the newest of: the version Baileys fetches, the one it ships with,
// and a known-good one.
const KNOWN_GOOD = [2, 3000, 1044015310];
const newest = (...vs) => vs.filter((v) => Array.isArray(v) && v.length === 3).sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0];
let patched = false;
async function connect() {
  if (DRY) { connected = true; relayState = "connected"; myNumber = "62800000000"; sock = fakeSocket(); log("DRY RUN: nothing is sent to WhatsApp."); return; }
  closeSocket();
  const my = gen;
  if (!patched) { patchBaileys(); patched = true; }
  const B = require("baileys"), makeWASocket = B.default || B.makeWASocket;
  const { state: auth, saveCreds } = await B.useMultiFileAuthState(authDir);
  const fetched = await timeout(B.fetchLatestBaileysVersion(), 10_000).then((v) => v?.version).catch(() => undefined);
  let shipped; try { shipped = JSON.parse(fs.readFileSync(path.join(path.dirname(require.resolve("baileys/package.json")), "lib", "Defaults", "baileys-version.json"), "utf8")).version; } catch { shipped = undefined; }
  const version = newest(fetched, shipped, KNOWN_GOOD);
  if (my !== gen) return; // a newer connect() started meanwhile
  const s = makeWASocket({ auth, version, browser: B.Browsers.macOS("Desktop"), printQRInTerminal: false, markOnlineOnConnect: false, syncFullHistory: false, logger: require("pino")({ level: "fatal" }) });
  sock = s;
  let sawQr = false; // a 408 only means "QR expired" when a QR was really shown; otherwise it is a network problem
  s.ev.on("creds.update", saveCreds);
  s.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
    if (my !== gen) return; // an old socket
    if (qr) {
      relayState = "qr"; fails = 0; sawQr = true;
      log("Scan the QR shown in the web app (Follow-up & Campaigns → WhatsApp → Automate) or this one: WhatsApp → Linked devices → Link a device.");
      require("qrcode-terminal").generate(qr, { small: true });
      api("qr", { qr }).catch((e) => log("qr:", e.message));
    }
    if (connection === "open") { relayState = "connected"; connected = true; fails = 0; myNumber = (s.user?.id || "").split(":")[0].split("@")[0]; log("Connected as " + mask(myNumber) + ". Ready: checking for messages every 10 s. Keep this window open (you can minimise it)."); void beat(); }
    if (connection === "close") {
      connected = false;
      if (updating) return; // the updated bot takes over this WhatsApp session
      const code = lastDisconnect?.error?.output?.statusCode, R = B.DisconnectReason;
      // Logged out on the phone (or a broken link): forget the old link and show a new QR in the web app. No manual steps.
      if (code === R.loggedOut || code === 401) {
        relayState = "logged_out"; myNumber = ""; log("WhatsApp is not linked any more. A new QR appears in the web app in a few seconds."); resetAuth(); void beat(); scheduleConnect(3_000); return;
      }
      if (code === R.restartRequired) { relayState = "connecting"; log("Linked. Finishing the connection…"); scheduleConnect(1_000); return; }
      if (code === R.timedOut && !registered() && sawQr) { relayState = "qr"; log("The QR was not scanned in time. Showing a new one…"); scheduleConnect(2_000); return; }
      fails++;
      if (code === R.connectionReplaced) { relayState = "error:440 other copy"; log("WhatsApp says this link is open somewhere else (another relay window or PC with the same link). Close the other one; retrying in 60 s."); scheduleConnect(60_000); return; }
      if (code === R.forbidden) { relayState = "error:403 blocked"; log("WhatsApp refused this number (403). Check the phone: the number may be restricted. Retrying in 5 minutes."); scheduleConnect(300_000); return; }
      // A half-finished link (QR shown, never completed) can make WhatsApp refuse every new attempt: start clean.
      if (!registered() && fails >= 2) { log("Starting the link from scratch (the last attempt did not finish)."); resetAuth(); }
      const wait = Math.min(60, 5 * 2 ** Math.min(fails - 1, 4)) * 1_000;
      relayState = ("error:" + (code || "net")).slice(0, 20);
      log(`Connection closed (${code || "network"}), reconnecting in ${wait / 1000} s…`); void beat(); scheduleConnect(wait);
    }
  });
  // Delivery / read receipts for messages this relay sent.
  s.ev.on("messages.update", (ups) => {
    if (my !== gen) return;
    for (const u of ups) {
      if (!u.key?.fromMe || !u.update?.status) continue;
      const status = u.update.status >= 4 ? "read" : u.update.status === 3 ? "delivered" : null;
      if (status) api("status", { messageId: u.key.id, status }).catch((e) => log("status:", e.message));
    }
  });
  // Opt-out: a reply "STOP" suppresses the number for WhatsApp from now on.
  s.ev.on("messages.upsert", ({ messages, type }) => {
    if (my !== gen || type !== "notify") return;
    for (const m of messages) {
      if (m.key.fromMe || !m.key.remoteJid?.endsWith("@s.whatsapp.net")) continue;
      const text = m.message?.conversation || m.message?.extendedTextMessage?.text || "";
      if (!/^\s*(stop|berhenti|unsubscribe|unreg)\s*[.!]?\s*$/i.test(text)) continue;
      const phone = m.key.remoteJid.split("@")[0];
      api("optout", { phone, text }).then(() => s.sendMessage(m.key.remoteJid, { text: "Baik, Anda tidak akan menerima pesan otomatis ini lagi. Terima kasih." })).catch((e) => log("optout:", e.message));
      log("Opt-out received from " + mask(phone));
    }
  });
}
function fakeSocket() {
  let n = 0;
  return {
    onWhatsApp: async (jid) => [{ exists: !jid.startsWith("620"), jid }],
    sendMessage: async (jid, content) => { log("DRY send →", mask(jid.split("@")[0]), content.text ? content.text.slice(0, 70).replace(/\n/g, " ") + "…" : "[file " + content.fileName + "]"); return { key: { id: "DRY" + ++n } }; },
    sendPresenceUpdate: async () => {},
  };
}

const sha = (f) => { try { return createHash("sha256").update(fs.readFileSync(path.join(dir, f))).digest("hex").slice(0, 16); } catch { return ""; } };
let updating = false;
async function beat() {
  try {
    const j = await api("heartbeat", { connected, number: myNumber, sentToday: state.sent, dailyCap: cfg.dailyCap, version: VERSION + (DRY ? "-dry" : ""), state: relayState, host: os.hostname().slice(0, 60), platform: process.platform + " · node " + process.versions.node });
    // "Link another number / new QR" pressed in the web app: log this device out and start a fresh link.
    if (j.command === "relink" && !DRY) {
      log("New link requested from the web app: logging out this WhatsApp and showing a new QR.");
      relayState = "logged_out"; connected = false; myNumber = "";
      const old = sock; gen++; sock = null; // its close event is ignored: only the connect below runs
      if (registered()) await timeout(Promise.resolve(old?.logout?.()).catch(() => {}), 8_000); // never hang the heartbeat
      try { old?.end?.(undefined); } catch { /* closed */ }
      resetAuth(); fails = 0; scheduleConnect(2_000);
    }
    const s = j.settings;
    if (s && typeof s === "object") {
      const next = { dailyCap: Math.min(60, Number(s.dailyCap) || cfg.dailyCap), minDelay: Number(s.minGapSec) || cfg.minDelay, maxDelay: Number(s.maxGapSec) || cfg.maxDelay };
      if (next.dailyCap !== cfg.dailyCap || next.minDelay !== cfg.minDelay || next.maxDelay !== cfg.maxDelay) log(`Settings from the web app: ${next.dailyCap}/day, ${next.minDelay}–${next.maxDelay} s apart, hours ${s.hours ? s.hours.from + "–" + s.hours.to : "any time"}.`);
      Object.assign(cfg, next);
    }
    if (j.latest && !updating) await selfUpdate(j.latest);
  } catch (e) { log("heartbeat:", e.message); }
}
/** A newer bot on the server: download it and restart in this same window (only when no new packages are needed). */
async function selfUpdate(latest) {
  if (!latest.index || latest.index === sha("index.mjs")) return;
  if (latest.pkg && latest.pkg !== sha("package.json")) { log("A bot update needs new packages: download the installer again from Follow-up & Campaigns → WhatsApp → Automate."); return; }
  updating = true;
  try {
    const r = await fetch(cfg.url + "/api/comm/relay?file=index.mjs", { headers: { Authorization: "Bearer " + cfg.token } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const code = await r.text();
    if (!code.includes("IMDS WA Relay")) throw new Error("unexpected file");
    fs.writeFileSync(path.join(dir, "index.mjs.new"), code); fs.renameSync(path.join(dir, "index.mjs.new"), path.join(dir, "index.mjs"));
    log("Updated the relay bot. Restarting…");
    try { sock?.end?.(undefined); } catch { /* closing */ }
    if (hasLoop()) process.exit(10); // the start window's loop starts the new version at once
    const child = spawn(process.execPath, [path.join(dir, "index.mjs"), ...process.argv.slice(2)], { cwd: dir, stdio: "inherit", env: { ...process.env, IMDS_RELAY_PARENT: String(process.pid) } });
    child.on("exit", (c) => process.exit(c ?? 0));
    stopLoop = true;
  } catch (e) { updating = false; log("update:", e.message); }
}
let stopLoop = false;
const startCmd = path.join(dir, "start-relay.cmd");
const hasLoop = () => { try { return fs.readFileSync(startCmd, "utf8").includes(":loop"); } catch { return false; } };
/** Older installs started the bot once ("node index.mjs" + "pause"): give them the restart loop. */
function upgradeStartScript() {
  if (process.platform !== "win32" || !fs.existsSync(startCmd) || hasLoop()) return;
  const old = fs.readFileSync(startCmd, "utf8").split(/\r?\n/), pathLine = old.find((l) => /^set PATH=/i.test(l)) || "";
  const lines = ["@echo off", `cd /d "${dir}"`, pathLine, "title IMDS WA Relay - keep this window open", ":loop", "node index.mjs", "if errorlevel 3 if not errorlevel 4 goto end", "if errorlevel 10 if not errorlevel 11 goto loop",
    "echo The relay stopped. Restarting in 10 seconds (close this window to stop it)...", "timeout /t 10 /nobreak >nul", "goto loop", ":end", "echo This relay was removed in the web app. Set it up again from Follow-up and Campaigns.", "pause"].filter(Boolean);
  try { fs.writeFileSync(startCmd, lines.join("\r\n") + "\r\n"); log("Start script upgraded: the relay now restarts by itself after a problem."); } catch (e) { log("start script:", e.message); }
}

// ---- one message ----
/** Files of a claimed message, downloaded in chunks (the claim answer carries only their names). */
async function download(item) {
  const out = [];
  for (const [index, f] of (item.files || []).entries()) {
    if (f.base64) { out.push({ ...f, buf: Buffer.from(f.base64, "base64") }); continue; } // old server answer
    const parts = []; let offset = 0, size = 0;
    for (let guard = 0; guard < 40; guard++) {
      const c = await api("file", { jobId: item.jobId, token: item.token, index, offset });
      parts.push(Buffer.from(c.base64 || "", "base64")); size = c.size;
      if (c.next == null) break; offset = c.next;
    }
    const buf = Buffer.concat(parts);
    if (buf.length !== size) throw new Error(`file “${f.name}” incomplete (${buf.length}/${size} bytes)`);
    out.push({ ...f, buf });
  }
  return out;
}
const isImage = (f) => /^image\/(jpeg|png|webp)$/i.test(f.mime || "");

async function sendOne(item) {
  const jid = item.to + "@s.whatsapp.net";
  let started = false;
  try {
    if (!connected) return await api("result", { jobId: item.jobId, token: item.token, outcome: "failed_before_send", detail: "Relay not connected" });
    const files = await download(item);
    const [hit] = await sock.onWhatsApp(jid);
    if (!hit?.exists) { await api("result", { jobId: item.jobId, token: item.token, outcome: "not_on_whatsapp", detail: "Number has no WhatsApp" }); log("Not on WhatsApp:", mask(item.to)); return; }
    // Last check with the web app: cancelled meanwhile → nothing is sent.
    if (item.proto >= 2) { const ok = await api("sending", { jobId: item.jobId, token: item.token }); if (!ok.ok) { log("Cancelled in the web app — not sent:", mask(item.to)); return; } }
    await sock.sendPresenceUpdate?.("composing", hit.jid || jid);
    await sleep(DRY ? 10 : 1500 + Math.random() * 2500);
    started = true; // from here the message may have left the phone
    const sent = await sock.sendMessage(hit.jid || jid, { text: item.text });
    // Photos go as photos (shown in the chat), other files as documents.
    for (const f of files) {
      await sleep(DRY ? 10 : 800 + Math.random() * 1200);
      if (isImage(f)) await sock.sendMessage(hit.jid || jid, { image: f.buf, mimetype: f.mime });
      else await sock.sendMessage(hit.jid || jid, { document: f.buf, mimetype: f.mime, fileName: f.name });
    }
    bump();
    await api("result", { jobId: item.jobId, token: item.token, outcome: "sent", messageId: sent?.key?.id });
    log(`Sent ${state.sent}/${cfg.dailyCap} → ${mask(item.to)} (${item.campaign})${files.length ? ` + ${files.length} file(s)` : ""}`);
  } catch (e) {
    // Before the send call nothing left the phone (safe to retry); after it the message may have gone out.
    await api("result", { jobId: item.jobId, token: item.token, outcome: started ? "unknown" : "failed_before_send", detail: String(e?.message || e).slice(0, 200) }).catch(() => {});
    log("Send failed:", e?.message || e);
  }
}

// ---- main loop ----
let lastIdle = 0;
async function loop() {
  let lastBeat = 0;
  for (;;) {
    if (stopLoop) return;
    if (Date.now() - lastBeat > (connected ? 5 * 60_000 : 20_000)) { lastBeat = Date.now(); void beat(); }
    if (state.day !== today()) state = { day: today(), sent: 0 };
    let worked = false;
    if (connected) {
      try {
        // Over the daily limit only tests may go; outside the sending hours the server hands over only urgent messages.
        const { items = [], stopped, urgentOnly, proto } = await api("claim", { limit: 1, proto: PROTO, capReached: state.sent >= cfg.dailyCap });
        if (stopped) log("Emergency stop is on in the web app.");
        if (items.length) log(`Sending ${items.length} message(s)…`);
        else if (Date.now() - lastIdle > 5 * 60_000) { lastIdle = Date.now(); log(`Waiting for messages · nothing queued${state.sent >= cfg.dailyCap ? " (today's limit reached: only tests go now)" : urgentOnly ? " (outside the sending hours: only “right away” sends and tests go now)" : ""} · sent today ${state.sent}/${cfg.dailyCap}${noise ? ` · ${noise} harmless decrypt notice(s) hidden` : ""}`); }
        for (const it of items) { await sendOne({ ...it, proto: proto || 1 }); worked = true; await sleep(DRY ? 50 : (cfg.minDelay + Math.random() * (cfg.maxDelay - cfg.minDelay)) * 1000); }
      } catch (e) { log(/HTTP 5\d\d|timeout|aborted|fetch failed/i.test(e.message) ? `The web app did not answer in time (${e.message.replace(/^claim: /, "")}); trying again — nothing is lost, a message picked up but not sent goes back to the queue.` : e.message); await sleep(15_000); }
    }
    if (ONCE && !worked) process.exit(0);
    if (!worked) await sleep((connected ? 10 : 3) * 1000);
  }
}

log(`IMDS WA Relay ${VERSION} → ${cfg.url} · sending rules come from the web app (fallback ${cfg.dailyCap}/day)`);
upgradeStartScript();
void beat();
await connect();
await loop();
