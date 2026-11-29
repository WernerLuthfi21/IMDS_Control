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
  dailyCap: Number(E.DAILY_CAP || 40), minDelay: Number(E.MIN_DELAY_SECONDS || 25), maxDelay: Number(E.MAX_DELAY_SECONDS || 75),
  hours: (E.WORK_HOURS || "08-17").split("-").map(Number), tz: E.TIMEZONE || "Asia/Jakarta", poll: Number(E.POLL_SECONDS || 60),
};
if (!cfg.token || cfg.token.length < 24) { console.error("Set RELAY_TOKEN in tools/wa-relay/.env (same as COMM_WA_RELAY_TOKEN in Vercel, at least 24 characters)."); process.exit(1); }

const log = (...a) => console.log(new Date().toLocaleString("en-GB", { timeZone: cfg.tz }), "·", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const localHour = () => Number(new Intl.DateTimeFormat("en-GB", { timeZone: cfg.tz, hour: "2-digit", hourCycle: "h23" }).format(new Date()));
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: cfg.tz }).format(new Date());
const inHours = () => { const h = localHour(); return h >= cfg.hours[0] && h < cfg.hours[1]; };
const mask = (n) => "+" + String(n).slice(0, 5) + "•••";

// ---- daily counter survives restarts ----
const stateFile = path.join(dir, "state.json");
let state = { day: today(), sent: 0 };
try { const s = JSON.parse(fs.readFileSync(stateFile, "utf8")); if (s.day === today()) state = s; } catch { /* first run */ }
const bump = () => { if (state.day !== today()) state = { day: today(), sent: 0 }; state.sent++; fs.writeFileSync(stateFile, JSON.stringify(state)); };

// ---- web app API ----
async function api(action, body = {}) {
  const r = await fetch(cfg.url + "/api/comm/relay", { method: "POST", headers: { Authorization: "Bearer " + cfg.token, "Content-Type": "application/json" }, body: JSON.stringify({ action, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { log("This relay was removed on Follow-up & Campaigns (or the token is wrong). Stopping."); process.exit(3); }
  if (!r.ok) throw new Error(`${action}: ${j.error || "HTTP " + r.status}`);
  return j;
}

// ---- WhatsApp connection ----
let sock = null, connected = false, myNumber = "";
async function connect() {
  if (DRY) { connected = true; myNumber = "62800000000"; sock = fakeSocket(); log("DRY RUN: nothing is sent to WhatsApp."); return; }
  const B = require("baileys"), makeWASocket = B.default || B.makeWASocket;
  const { state: auth, saveCreds } = await B.useMultiFileAuthState(path.join(dir, "auth"));
  const { version } = await B.fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
  sock = makeWASocket({ auth, version, browser: B.Browsers.windows("IMDS Relay"), printQRInTerminal: false, markOnlineOnConnect: false, syncFullHistory: false, logger: require("pino")({ level: "warn" }) });
  sock.ev.on("creds.update", saveCreds);
  sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      log("Scan the QR on Follow-up & Campaigns (or this one) in WhatsApp → Linked devices → Link a device:");
      require("qrcode-terminal").generate(qr, { small: true });
      api("qr", { qr }).catch((e) => log("qr:", e.message));
    }
    if (connection === "open") { connected = true; myNumber = (sock.user?.id || "").split(":")[0].split("@")[0]; log("Connected as " + mask(myNumber)); void beat(); }
    if (connection === "close") {
      connected = false;
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === B.DisconnectReason.loggedOut) { log("Logged out from the phone. Delete the auth folder and start again to scan a new QR."); void beat(); process.exit(2); }
      log("Connection closed (" + (code || "unknown") + "), reconnecting in 10 s…"); setTimeout(() => void connect(), 10_000);
    }
  });
  // Delivery / read receipts for messages this relay sent.
  sock.ev.on("messages.update", (ups) => {
    for (const u of ups) {
      if (!u.key?.fromMe || !u.update?.status) continue;
      const status = u.update.status >= 4 ? "read" : u.update.status === 3 ? "delivered" : null;
      if (status) api("status", { messageId: u.key.id, status }).catch((e) => log("status:", e.message));
    }
  });
  // Opt-out: a reply "STOP" suppresses the number for WhatsApp from now on.
  sock.ev.on("messages.upsert", ({ messages, type }) => {
    if (type !== "notify") return;
    for (const m of messages) {
      if (m.key.fromMe || !m.key.remoteJid?.endsWith("@s.whatsapp.net")) continue;
      const text = m.message?.conversation || m.message?.extendedTextMessage?.text || "";
      if (!/^\s*(stop|berhenti|unsubscribe|unreg)\s*[.!]?\s*$/i.test(text)) continue;
      const phone = m.key.remoteJid.split("@")[0];
      api("optout", { phone, text }).then(() => sock.sendMessage(m.key.remoteJid, { text: "Baik, Anda tidak akan menerima pesan otomatis ini lagi. Terima kasih." })).catch((e) => log("optout:", e.message));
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

async function beat() {
  try { await api("heartbeat", { connected, number: myNumber, sentToday: state.sent, dailyCap: cfg.dailyCap, version: "1.0.0" + (DRY ? "-dry" : "") }); }
  catch (e) { log("heartbeat:", e.message); }
}

// ---- one message ----
async function sendOne(item) {
  const jid = item.to + "@s.whatsapp.net";
  let started = false;
  try {
    if (!connected) return await api("result", { jobId: item.jobId, token: item.token, outcome: "failed_before_send", detail: "Relay not connected" });
    const [hit] = await sock.onWhatsApp(jid);
    if (!hit?.exists) { await api("result", { jobId: item.jobId, token: item.token, outcome: "not_on_whatsapp", detail: "Number has no WhatsApp" }); log("Not on WhatsApp:", mask(item.to)); return; }
    await sock.sendPresenceUpdate?.("composing", hit.jid || jid);
    await sleep(DRY ? 10 : 1500 + Math.random() * 2500);
    started = true; // from here the message may have left the phone
    const sent = await sock.sendMessage(hit.jid || jid, { text: item.text });
    for (const f of item.files || []) if (f.base64) await sock.sendMessage(hit.jid || jid, { document: Buffer.from(f.base64, "base64"), mimetype: f.mime, fileName: f.name });
    bump();
    await api("result", { jobId: item.jobId, token: item.token, outcome: "sent", messageId: sent?.key?.id });
    log(`Sent ${state.sent}/${cfg.dailyCap} → ${mask(item.to)} (${item.campaign})`);
  } catch (e) {
    // Before the send call nothing left the phone (safe to retry); after it the message may have gone out.
    await api("result", { jobId: item.jobId, token: item.token, outcome: started ? "unknown" : "failed_before_send", detail: String(e?.message || e).slice(0, 200) }).catch(() => {});
    log("Send failed:", e?.message || e);
  }
}

// ---- main loop ----
async function loop() {
  let lastBeat = 0;
  for (;;) {
    if (Date.now() - lastBeat > 5 * 60_000) { lastBeat = Date.now(); void beat(); }
    if (state.day !== today()) state = { day: today(), sent: 0 };
    let worked = false;
    if (connected && (inHours() || DRY) && state.sent < cfg.dailyCap) {
      try {
        const { items = [], stopped } = await api("claim", { limit: 1 });
        if (stopped) log("Emergency stop is on in the web app.");
        for (const it of items) { await sendOne(it); worked = true; await sleep(DRY ? 50 : (cfg.minDelay + Math.random() * (cfg.maxDelay - cfg.minDelay)) * 1000); }
      } catch (e) { log("claim:", e.message); }
    }
    if (ONCE && !worked) process.exit(0);
    if (!worked) await sleep(cfg.poll * 1000);
  }
}

log(`IMDS WA Relay → ${cfg.url} · cap ${cfg.dailyCap}/day · ${cfg.hours[0]}:00–${cfg.hours[1]}:00 ${cfg.tz}`);
await connect();
await loop();
