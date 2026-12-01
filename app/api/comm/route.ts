import { NextRequest, NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { approve, approvalParts, changedSinceApproval } from "@/lib/comm/approval";
import { activeConsent, estimateCost } from "@/lib/comm/eligibility";
import { checkFile } from "@/lib/comm/files";
import { filesFor } from "@/lib/comm/outbox";
import { can, type CommAction } from "@/lib/comm/permissions";
import { CAPS } from "@/lib/comm/providers/types";
import { missingVariables, render, undefinedPlaceholders, valuesFor, waPlaceholderProblems } from "@/lib/comm/render";
import { slotsBetween } from "@/lib/comm/schedule";
import { waModeFor, whatsappProvider, workerEnabled } from "@/lib/comm/runtime";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashToken, newRelayToken } from "@/lib/comm/relay-store";
import { unixInstaller, windowsInstaller } from "@/lib/comm/relay-installer";
import type { Campaign, Consent, Contact, FileRef, TemplateRevision } from "@/lib/comm/types";
import { buildQuick, normalizeAddress, purposeOf, type QuickInput } from "@/lib/comm/quick";
import { SupabaseStore } from "@/lib/comm/supabase-store";
import { planRun, workOnce } from "@/lib/comm/outbox";
import { emailProvider } from "@/lib/comm/runtime";
import { parseSenders } from "@/lib/followup/payload";
import { sanitizeRelaySettings } from "@/lib/comm/relay-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Db = NonNullable<Awaited<ReturnType<typeof createClient>>>;
type Row = Record<string, unknown>;
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

function campaignOf(r: Row): Campaign {
  return { id: String(r.id), name: String(r.name), purpose: String(r.purpose), channel: r.channel as Campaign["channel"], language: String(r.language), sender: String(r.sender), templateId: String(r.template_id), revisionId: String(r.revision_id),
    audience: r.audience as Campaign["audience"], sharedFiles: (r.shared_files as FileRef[]) || [], personalFiles: (r.personal_files as Record<string, FileRef>) || {}, schedule: r.schedule as Campaign["schedule"], limits: r.limits as Campaign["limits"],
    values: (r.values as Record<string, string>) || {}, status: r.status as Campaign["status"], approval: (r.approval as Campaign["approval"]) || undefined, createdBy: String(r.created_by || "") };
}
function revisionOf(r: Row): TemplateRevision {
  return { id: String(r.id), templateId: String(r.template_id), rev: Number(r.rev), language: String(r.language), category: (r.category as TemplateRevision["category"]) || undefined, content: r.content as TemplateRevision["content"],
    variables: (r.variables as TemplateRevision["variables"]) || [], status: r.status as TemplateRevision["status"], createdBy: String(r.created_by), createdAt: String(r.created_at), approvedBy: r.approved_by ? String(r.approved_by) : undefined, provider: (r.provider as TemplateRevision["provider"]) || undefined };
}
const contactOf = (r: Row): Contact => ({ id: String(r.id), name: String(r.name), email: r.email ? String(r.email) : undefined, phone: r.phone ? String(r.phone) : undefined, attributes: (r.attributes as Record<string, string>) || {} });
async function rows(db: Db, table: string, q?: (b: ReturnType<Db["from"]>) => unknown) {
  const base = db.from(table).select(table === "comm_files" ? "id,version,name,mime,size,sha256,owner_contact_id,available,created_at" : "*");
  const { data, error } = await ((q ? q(base as never) : base.limit(2000)) as unknown as Promise<{ data: Row[] | null; error: { message: string } | null }>);
  if (error) throw new Error(error.message);
  return data || [];
}
async function audit(db: Db, actor: string, action: string, id: string | null, metadata: Row) {
  await db.from("audit_events").insert({ actor_id: actor, action: "COMM_" + action, entity_type: "comm", entity_id: id, metadata });
}

/** Everything the Communications page shows: templates and revisions, campaigns with what changed since approval,
 *  contacts with consent, files (metadata only), job status counts and recent job history, permissions, provider state. */
export async function GET() {
  const auth = await getAuthContext();
  if (!auth.configured) return bad("Supabase is not configured.", 503);
  if (!auth.userId) return bad("Authentication required.", 401);
  if (!can(auth.role, "read")) return bad("Internal workspace access required.", 403);
  const db = await createClient(); if (!db) return bad("Supabase is not configured.", 503);
  try {
    const [templates, revisions, campaigns, contacts, consents, files, jobs] = await Promise.all([
      rows(db, "comm_templates"), rows(db, "comm_template_revisions"), rows(db, "comm_campaigns"), rows(db, "comm_contacts"), rows(db, "comm_consents"), rows(db, "comm_files"),
      rows(db, "comm_jobs", (b) => (b as unknown as { order: (c: string, o: unknown) => { limit: (n: number) => unknown } }).order("updated_at", { ascending: false }).limit(500)),
    ]);
    const revs = revisions.map(revisionOf);
    const camps = campaigns.map((r) => { const c = campaignOf(r), rev = revs.find((x) => x.id === c.revisionId); return { ...c, changed: rev ? changedSinceApproval(c, rev) : ["template missing"] }; });
    return NextResponse.json({ role: auth.role, me: auth.userId, can: Object.fromEntries((["compose", "approve", "schedule", "send", "stop", "audit", "consent"] as CommAction[]).map((a) => [a, can(auth.role, a)])),
      templates, revisions: revs, campaigns: camps, contacts: contacts.map(contactOf), consents, files, jobs, caps: CAPS, senders: parseSenders(process.env.FOLLOWUP_SENDERS), provider: { whatsapp: Boolean(whatsappProvider()), worker: workerEnabled(), ...(await relayInfo(auth.role)) } }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (/does not exist|schema cache/i.test(m)) return NextResponse.json({ tableMissing: true, error: "Run supabase/migrations/20261129010000_communication_foundation.sql first." }, { status: 503 });
    return bad(m, 500);
  }
}

/** Paired relays for Follow-up & Campaigns; the pairing QR only for admins and only while fresh (≤ 60 s). */
async function relayInfo(role: string | null) {
  const admin = createAdminClient();
  if (!admin) return { mode: "off" as const, relay: null, relays: [] };
  const mode = await waModeFor(admin);
  const cols = "id,name,created_at,last_seen_at,connected,number_masked,sent_today,daily_cap,version,qr,qr_at";
  let first = await admin.from("comm_relays").select(cols + ",settings,state,host,platform,command").is("revoked_at", null).order("created_at", { ascending: false }).limit(10) as unknown as { data: Row[] | null; error: { message: string } | null };
  if (first.error) first = await admin.from("comm_relays").select(cols + ",settings").is("revoked_at", null).order("created_at", { ascending: false }).limit(10) as unknown as { data: Row[] | null; error: { message: string } | null };
  let data = first.data;
  if (first.error) ({ data } = await admin.from("comm_relays").select(cols).is("revoked_at", null).order("created_at", { ascending: false }).limit(10) as unknown as { data: Row[] | null });
  const now = Date.now();
  const relays = (data || []).map((r) => ({ id: String(r.id), name: String(r.name), createdAt: String(r.created_at), lastSeen: r.last_seen_at ? String(r.last_seen_at) : null, connected: Boolean(r.connected),
    number: r.number_masked ? String(r.number_masked) : "", sentToday: Number(r.sent_today) || 0, dailyCap: Number(r.daily_cap) || 0, version: r.version ? String(r.version) : "",
    qr: role === "admin" && r.qr && r.qr_at && now - Date.parse(String(r.qr_at)) < 60_000 ? String(r.qr) : null,
    settings: sanitizeRelaySettings((r as { settings?: unknown }).settings), outdated: !/^2\.[1-9]/.test(String(r.version || "")) && Boolean(r.version),
    state: (r as { state?: string }).state || (r.connected ? "connected" : r.last_seen_at ? "starting" : "not_installed"), host: (r as { host?: string }).host || "", platform: (r as { platform?: string }).platform || "", pending: (r as { command?: string }).command || null }));
  const live = relays.find((r) => r.connected) || relays[0];
  return { mode, relays, relay: live ? { at: live.lastSeen || live.createdAt, connected: live.connected, number: live.number, sentToday: live.sentToday, dailyCap: live.dailyCap } : null };
}

type Body = Row & { action?: string };
export async function POST(request: NextRequest) {
  const auth = await getAuthContext();
  if (!auth.configured) return bad("Supabase is not configured.", 503);
  if (!auth.userId) return bad("Authentication required.", 401);
  const db = await createClient(); if (!db) return bad("Supabase is not configured.", 503);
  const ct = request.headers.get("content-type") || "";
  if (ct.startsWith("multipart/form-data")) {
    try { return await upload(request, db, auth.userId, auth.role); }
    catch (e) { return bad("The file could not be uploaded: " + (e instanceof Error ? e.message : String(e)), 500); }
  }
  const b = (await request.json().catch(() => null)) as Body | null;
  if (!b?.action) return bad("An action is required.");
  const need = (a: CommAction) => (can(auth.role, a) ? null : bad(`Your role cannot ${a}.`, 403));
  const now = new Date().toISOString();
  try {
    switch (b.action) {
      case "save-revision": {
        const deny = need("compose"); if (deny) return deny;
        let templateId = String(b.templateId || "");
        if (!templateId) {
          const { data, error } = await db.from("comm_templates").insert({ name: String(b.name || "Untitled"), purpose: String(b.purpose || ""), channel: String(b.channel || "email"), created_by: auth.userId }).select("id").single();
          if (error) return bad(error.message); templateId = String(data.id);
        }
        const { data: latest } = await db.from("comm_template_revisions").select("id,rev,status").eq("template_id", templateId).order("rev", { ascending: false }).limit(1);
        const content = b.content as TemplateRevision["content"], variables = (b.variables as TemplateRevision["variables"]) || [];
        const problems = [...undefinedPlaceholders(content, variables).map((k) => `{${k}} is not a defined variable.`), ...waPlaceholderProblems(content)];
        const fields = { language: String(b.language || "en"), category: b.category || null, content, variables, provider: b.provider || null };
        const top = latest?.[0];
        // A draft is edited in place; an approved (or in-review) revision is never changed: the edit becomes a new revision.
        if (top && top.status === "draft") { const { error } = await db.from("comm_template_revisions").update(fields).eq("id", top.id); if (error) return bad(error.message); await audit(db, auth.userId, "REVISION_EDITED", String(top.id), { templateId }); return NextResponse.json({ templateId, revisionId: top.id, rev: top.rev, problems }); }
        const { data, error } = await db.from("comm_template_revisions").insert({ template_id: templateId, rev: Number(top?.rev || 0) + 1, ...fields, created_by: auth.userId }).select("id,rev").single();
        if (error) return bad(error.message);
        await audit(db, auth.userId, "REVISION_CREATED", String(data.id), { templateId, rev: data.rev });
        return NextResponse.json({ templateId, revisionId: data.id, rev: data.rev, problems });
      }
      case "duplicate-template": case "archive-template": {
        const deny = need("compose"); if (deny) return deny;
        const { data: t } = await db.from("comm_templates").select("*").eq("id", String(b.templateId)).single();
        if (!t) return bad("Template not found.", 404);
        if (b.action === "archive-template") { await db.from("comm_templates").update({ archived_at: now }).eq("id", t.id); await audit(db, auth.userId, "TEMPLATE_ARCHIVED", String(t.id), {}); return NextResponse.json({ ok: true }); }
        const { data: last } = await db.from("comm_template_revisions").select("*").eq("template_id", t.id).order("rev", { ascending: false }).limit(1);
        const { data: copy, error } = await db.from("comm_templates").insert({ name: String(t.name) + " (copy)", purpose: t.purpose, channel: t.channel, created_by: auth.userId }).select("id").single();
        if (error) return bad(error.message);
        if (last?.[0]) await db.from("comm_template_revisions").insert({ template_id: copy.id, rev: 1, language: last[0].language, category: last[0].category, content: last[0].content, variables: last[0].variables, created_by: auth.userId });
        return NextResponse.json({ templateId: copy.id });
      }
      case "approve-revision": {
        const deny = need("approve"); if (deny) return deny;
        const { data: r } = await db.from("comm_template_revisions").select("*").eq("id", String(b.revisionId)).single();
        if (!r) return bad("Revision not found.", 404);
        const rev = revisionOf(r), problems = [...undefinedPlaceholders(rev.content, rev.variables), ...waPlaceholderProblems(rev.content)];
        if (problems.length) return bad("Fix the template first: " + problems.join("; "), 422);
        const { error } = await db.from("comm_template_revisions").update({ status: "approved", approved_by: auth.userId, approved_at: now }).eq("id", r.id);
        if (error) return bad(error.message);
        await db.from("comm_template_revisions").update({ status: "superseded" }).eq("template_id", r.template_id).eq("status", "approved").neq("id", r.id);
        await audit(db, auth.userId, "REVISION_APPROVED", String(r.id), { rev: r.rev });
        return NextResponse.json({ ok: true });
      }
      case "set-provider-status": {
        // Recorded by an admin from WhatsApp Manager (no Meta template API is wired yet). A new revision starts as not_submitted.
        const deny = need("send"); if (deny) return deny;
        const status = String(b.status); if (!["not_submitted", "pending", "approved", "rejected", "paused"].includes(status)) return bad("Unknown provider status.");
        const { error } = await db.from("comm_template_revisions").update({ provider: { name: String(b.name || ""), status, reason: b.reason ? String(b.reason) : undefined } }).eq("id", String(b.revisionId));
        if (error) return bad(error.message); await audit(db, auth.userId, "PROVIDER_STATUS", String(b.revisionId), { status }); return NextResponse.json({ ok: true });
      }
      case "save-campaign": {
        const deny = need("compose"); if (deny) return deny;
        const c = b.campaign as Partial<Campaign> & { id?: string };
        const fields = { name: c.name, purpose: c.purpose, channel: c.channel, language: c.language, sender: c.sender, template_id: c.templateId, revision_id: c.revisionId, audience: c.audience, shared_files: c.sharedFiles || [], personal_files: c.personalFiles || {}, schedule: c.schedule, limits: c.limits, values: c.values || {}, updated_at: now };
        if (c.id) {
          const { data: cur } = await db.from("comm_campaigns").select("status,version").eq("id", c.id).single();
          if (!cur) return bad("Campaign not found.", 404);
          if (Number(b.baseVersion) !== Number(cur.version)) return bad("Someone else changed this campaign. Reload to see their version; your edits are still in the form.", 409);
          // Any change after approval sends it back to draft: queued jobs are cancelled by the worker, nothing old is sent.
          const { error } = await db.from("comm_campaigns").update({ ...fields, status: "draft", version: Number(cur.version) + 1 }).eq("id", c.id).eq("version", cur.version);
          if (error) return bad(error.message); await audit(db, auth.userId, "CAMPAIGN_EDITED", c.id, { wasStatus: cur.status }); return NextResponse.json({ id: c.id, version: Number(cur.version) + 1, backToDraft: cur.status !== "draft" });
        }
        const { data, error } = await db.from("comm_campaigns").insert({ ...fields, created_by: auth.userId }).select("id,version").single();
        if (error) return bad(error.message); await audit(db, auth.userId, "CAMPAIGN_CREATED", String(data.id), {}); return NextResponse.json({ id: data.id, version: data.version });
      }
      case "preview": {
        const c = b.campaign as Campaign, { data: r } = await db.from("comm_template_revisions").select("*").eq("id", c.revisionId).single();
        if (!r) return bad("Pick a template revision.");
        const rev = revisionOf(r), people = (await rows(db, "comm_contacts", (q) => (q as unknown as { in: (c: string, v: string[]) => unknown }).in("id", c.audience.contactIds))).map(contactOf);
        const consents = (await rows(db, "comm_consents", (q) => (q as unknown as { in: (c: string, v: string[]) => unknown }).in("contact_id", c.audience.contactIds))).map((x) => ({ contactId: String(x.contact_id), channel: x.channel, purpose: String(x.purpose), grantedAt: String(x.granted_at), source: String(x.source), evidence: String(x.evidence), revokedAt: x.revoked_at ? String(x.revoked_at) : undefined }) as Consent);
        const caps = CAPS[c.channel], at = new Date();
        const anchor = c.schedule.kind === "relative" ? c.values?.[c.schedule.to] : undefined;
        const slots = slotsBetween(c.schedule, at, new Date(at.getTime() + 366 * 86400_000), c.limits, anchor).slice(0, 20);
        const perRecipient = people.map((p) => {
          const vals = valuesFor(p, c.values || {}), files = filesFor(c, p.id);
          return { contactId: p.id, name: p.name, address: c.channel === "email" ? p.email : p.phone, rendered: render(rev.content, vals), missing: missingVariables(rev.variables, vals, p.id),
            files: files.files.map((f) => f.name + " v" + f.version), fileError: files.error, consent: Boolean(activeConsent(consents, p.id, c.channel, c.purpose, at)) };
        });
        const fileCount = c.sharedFiles.length + (Object.keys(c.personalFiles).length ? 1 : 0);
        return NextResponse.json({ perRecipient, slots, caps, cost: estimateCost(perRecipient.filter((x) => !x.missing.length).length, Math.max(1, slots.length), c.limits),
          channelWarning: fileCount > caps.maxFiles ? `This ${c.channel} message can carry ${caps.maxFiles} file(s); ${fileCount} are selected. ${caps.note}` : null,
          problems: [...undefinedPlaceholders(rev.content, rev.variables).map((k) => `{${k}} is not a defined variable.`), ...waPlaceholderProblems(rev.content)] });
      }
      case "approve-campaign": case "activate": case "pause": case "resume": case "stop": {
        const act: CommAction = b.action === "approve-campaign" ? "approve" : b.action === "activate" || b.action === "resume" ? "schedule" : "stop";
        const deny = need(act); if (deny) return deny;
        const { data: row } = await db.from("comm_campaigns").select("*").eq("id", String(b.id)).single();
        if (!row) return bad("Campaign not found.", 404);
        const c = campaignOf(row), { data: r } = await db.from("comm_template_revisions").select("*").eq("id", c.revisionId).single();
        if (!r) return bad("Template revision missing.");
        const rev = revisionOf(r);
        let patch: Row = {};
        if (b.action === "approve-campaign") {
          try { patch = { approval: approve(c, rev, auth.userId, now, { providerCheck: (createAdminClient() ? await waModeFor(createAdminClient()!) : "off") !== "relay" }), status: "approved" }; } catch (e) { return bad(e instanceof Error ? e.message : String(e), 409); }
        } else if (b.action === "activate" || b.action === "resume") {
          const changed = changedSinceApproval(c, rev);
          if (changed.length) return bad("Changed since approval: " + changed.join(", ") + ". Approve again.", 409);
          const est = estimateCost(c.audience.contactIds.length, 1, c.limits);
          if (!est.withinCap) return bad(`Estimated USD ${est.usd} per run exceeds the cost cap of USD ${c.limits.costCapUsd}.`, 409);
          if (c.channel === "whatsapp" && !can(auth.role, "send")) return bad("Only an admin can activate a WhatsApp campaign.", 403);
          patch = { status: "active" };
        } else patch = { status: b.action === "pause" ? "paused" : "stopped" };
        const { error } = await db.from("comm_campaigns").update({ ...patch, updated_at: now }).eq("id", c.id);
        if (error) return bad(error.message);
        await audit(db, auth.userId, "CAMPAIGN_" + String(b.action).toUpperCase().replace("-", "_"), c.id, { parts: b.action === "approve-campaign" ? Object.keys(approvalParts(c, rev)) : undefined });
        return NextResponse.json({ ok: true, status: patch.status });
      }
      case "quick-send": return await quickSend(b, db, auth.userId, auth.role, auth.email);
      case "cancel-send": case "delete-sends": case "clear-finished": case "resend-unconfirmed": {
        // Cancel: stop + cancel everything still waiting. Delete / clear: cancel what still waits, then remove the sends
        // and their log for good (only a message leaving this very moment keeps its send until it is done).
        if (!["admin", "preparer", "reviewer"].includes(auth.role || "")) return bad("Admin, preparer or reviewer role is required.", 403);
        const admin = createAdminClient(); if (!admin) return bad("SUPABASE_SERVICE_ROLE_KEY is not set on the server.", 503);
        const { cancelCampaign, deleteCampaigns, resendUnconfirmed, sendingNow } = await import("@/lib/comm/cleanup");
        if (b.action === "cancel-send") { const n = await cancelCampaign(admin, String(b.id)); await audit(db, auth.userId, "SEND_CANCELLED", String(b.id), { cancelled: n }); return NextResponse.json({ cancelled: n }); }
        if (b.action === "resend-unconfirmed") { const n = await resendUnconfirmed(admin, String(b.id)); await audit(db, auth.userId, "SEND_RESENT_UNCONFIRMED", String(b.id), { requeued: n }); return NextResponse.json({ requeued: n }); }
        let ids = Array.isArray(b.ids) ? (b.ids as unknown[]).map(String) : [];
        if (b.action === "clear-finished") {
          const { data } = await admin.from("comm_campaigns").select("id").eq("purpose", String(b.purpose || "")).in("status", ["completed", "stopped"]).limit(500);
          ids = (data || []).map((r) => String(r.id));
        }
        ids = ids.slice(0, 500);
        let cancelled = 0;
        const keep = await sendingNow(admin, ids);
        if (b.action === "delete-sends") for (const id of ids) cancelled += await cancelCampaign(admin, id);
        else {
          // Clear history never touches a send that still has messages waiting.
          const { data: waiting } = await admin.from("comm_jobs").select("campaign_id").in("campaign_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]).in("status", ["queued", "claimed", "handed_off"]);
          for (const r of waiting || []) keep.add(String(r.campaign_id));
        }
        const n = await deleteCampaigns(admin, ids.filter((id) => !keep.has(id)));
        await audit(db, auth.userId, "SENDS_DELETED", null, { deleted: n, kept: keep.size, cancelled });
        return NextResponse.json({ deleted: n, kept: keep.size, cancelled });
      }
      case "relay-settings": {
        if (auth.role !== "admin") return bad("Only an admin can change the WhatsApp sender settings.", 403);
        const admin = createAdminClient(); if (!admin) return bad("SUPABASE_SERVICE_ROLE_KEY is not set on the server.", 503);
        const settings = sanitizeRelaySettings(b.settings);
        const { error } = await admin.from("comm_relays").update({ settings }).eq("id", String(b.id));
        if (error) return bad(/settings/.test(error.message) ? "Run supabase/migrations/20261130020000_comm_relay_settings.sql first." : error.message);
        await audit(db, auth.userId, "RELAY_SETTINGS", String(b.id), settings as unknown as Row);
        return NextResponse.json({ settings });
      }
      case "send-status": {
        // Per recipient: name, address (masked), status and its plain reason — for "Sent ✓ / Delivered ✓✓ / Not on WhatsApp".
        if (!can(auth.role, "read")) return bad("Internal workspace access required.", 403);
        const ids = (Array.isArray(b.ids) ? b.ids : [b.id]).map(String).filter(Boolean).slice(0, 20);
        if (!ids.length) return bad("Which send?");
        const { data: jobs, error } = await db.from("comm_jobs").select("id,campaign_id,contact_id,status,reason,updated_at,attempts").in("campaign_id", ids).order("updated_at", { ascending: false }).limit(1000);
        if (error) return bad(error.message);
        const cids = [...new Set((jobs || []).map((j) => String(j.contact_id)))];
        const { data: people } = cids.length ? await db.from("comm_contacts").select("id,name,email,phone").in("id", cids) : { data: [] as Row[] };
        const who = new Map((people || []).map((p) => [String(p.id), p]));
        const mask = (v: unknown) => { const t = String(v || ""); return t.includes("@") ? t : t ? "+" + t.slice(0, 5) + "•••" + t.slice(-3) : ""; };
        const { data: runs } = await db.from("comm_runs").select("campaign_id,outcome,slot").in("campaign_id", ids).order("slot", { ascending: false }).limit(50);
        return NextResponse.json({ jobs: (jobs || []).map((j) => { const p = who.get(String(j.contact_id)); return { id: j.id, campaignId: j.campaign_id, contactId: j.contact_id, name: p?.name || String(j.contact_id), address: mask(p?.phone || p?.email), status: j.status, reason: j.reason, at: j.updated_at, attempts: j.attempts }; }), runs: runs || [] }, { headers: { "Cache-Control": "no-store" } });
      }
      case "relay-command": {
        if (auth.role !== "admin") return bad("Only an admin can do this.", 403);
        const admin = createAdminClient(); if (!admin) return bad("SUPABASE_SERVICE_ROLE_KEY is not set on the server.", 503);
        if (b.command !== "relink") return bad("Unknown command.");
        const { error } = await admin.from("comm_relays").update({ command: "relink", connected: false }).eq("id", String(b.id));
        if (error) return bad(/command/.test(error.message) ? "Run supabase/migrations/20261130030000_comm_relay_state.sql first." : error.message);
        await audit(db, auth.userId, "RELAY_RELINK", String(b.id), {});
        return NextResponse.json({ ok: true });
      }
      case "audience-preview": {
        // The live list as the next run will see it (refreshed now).
        if (!["admin", "preparer", "reviewer"].includes(auth.role || "")) return bad("Admin, preparer or reviewer role is required.", 403);
        const admin = createAdminClient(); if (!admin) return bad("SUPABASE_SERVICE_ROLE_KEY is not set on the server.", 503);
        const list = b.source === "judgement" ? await (await import("@/lib/comm/judgement-sync")).syncJudgementContacts(admin) : (await (await import("@/lib/comm/imds-sync")).syncImdsContacts(admin)).contacts;
        return NextResponse.json({ contacts: list.map((c) => ({ id: c.id, name: c.name, email: c.email, phone: c.phone, values: c.attributes })) }, { headers: { "Cache-Control": "no-store" } });
      }
      case "create-relay": case "revoke-relay": {
        if (auth.role !== "admin") return bad("Only an admin can set up or remove the WhatsApp relay.", 403);
        const admin = createAdminClient(); if (!admin) return bad("SUPABASE_SERVICE_ROLE_KEY is not set on the server.", 503);
        if (b.action === "revoke-relay") {
          const { error } = await admin.from("comm_relays").update({ revoked_at: now, connected: false, qr: null }).eq("id", String(b.id));
          if (error) return bad(error.message); await audit(db, auth.userId, "RELAY_REVOKED", String(b.id), {}); return NextResponse.json({ ok: true });
        }
        const token = newRelayToken();
        const replaces = b.replaces ? String(b.replaces) : null;
        let { data, error } = await admin.from("comm_relays").insert({ name: String(b.name || "WA Relay").slice(0, 60), token_hash: hashToken(token), created_by: auth.userId, ...(replaces ? { replaces } : {}) }).select("id").single();
        if (error && replaces && /replaces/.test(error.message)) ({ data, error } = await admin.from("comm_relays").insert({ name: String(b.name || "WA Relay").slice(0, 60), token_hash: hashToken(token), created_by: auth.userId }).select("id").single());
        if (error || !data) return bad(/does not exist|schema cache/i.test(error?.message || "") ? "Run supabase/migrations/20261129030000_comm_relays.sql first." : error?.message || "Could not create the relay.");
        await audit(db, auth.userId, "RELAY_CREATED", String(data.id), {});
        const origin = request.nextUrl.origin;
        // The token exists only inside these files (stored hashed): download one and keep it private.
        return NextResponse.json({ id: data.id, windows: windowsInstaller(origin, token), unix: unixInstaller(origin, token) }, { headers: { "Cache-Control": "no-store" } });
      }
      case "import-imds": {
        // Suppliers with outstanding IMDS parts → contacts (WhatsApp number from the Directory). Consent is not created.
        const deny = need("consent"); if (deny) return deny;
        const { syncImdsContacts } = await import("@/lib/comm/imds-sync");
        const r = await syncImdsContacts(db as never);
        await audit(db, auth.userId, "IMDS_CONTACTS_IMPORTED", null, { suppliers: r.suppliers, withNumber: r.withNumber });
        return NextResponse.json(r);
      }
      case "bulk-consent": {
        const deny = need("consent"); if (deny) return deny;
        const ids = Array.isArray(b.contactIds) ? (b.contactIds as unknown[]).map(String).slice(0, 2000) : [];
        if (!ids.length) return bad("Select at least one contact.");
        if (!String(b.source || "").trim() || !String(b.evidence || "").trim()) return bad("Consent needs a source and evidence (e.g. kick-off meeting minutes, supplier reply). Group membership is not consent.");
        const rows = ids.map((id) => ({ contact_id: id, channel: String(b.channel), purpose: String(b.purpose), granted_at: String(b.grantedAt || now), source: String(b.source), evidence: String(b.evidence), recorded_by: auth.userId }));
        const { error } = await db.from("comm_consents").insert(rows);
        if (error) return bad(error.message);
        await audit(db, auth.userId, "CONSENT_RECORDED_BULK", null, { count: ids.length, channel: b.channel, purpose: b.purpose });
        return NextResponse.json({ recorded: ids.length });
      }
      case "upsert-contact": {
        const deny = need("consent"); if (deny) return deny;
        const p = b.contact as Contact;
        if (!p?.id || !p.name) return bad("A contact needs an id and a name.");
        const { error } = await db.from("comm_contacts").upsert({ id: p.id, name: p.name, email: p.email || null, phone: p.phone || null, attributes: p.attributes || {}, source: String(b.source || "manual") });
        if (error) return bad(error.message); return NextResponse.json({ ok: true });
      }
      case "record-consent": case "revoke-consent": {
        const deny = need("consent"); if (deny) return deny;
        if (b.action === "revoke-consent") { const { error } = await db.from("comm_consents").update({ revoked_at: now }).eq("id", String(b.consentId)).is("revoked_at", null); if (error) return bad(error.message); await audit(db, auth.userId, "CONSENT_REVOKED", String(b.consentId), {}); return NextResponse.json({ ok: true }); }
        if (!String(b.source || "").trim() || !String(b.evidence || "").trim()) return bad("Consent needs a source and evidence (e.g. registration form, signed sheet). Group membership is not consent.");
        const { data, error } = await db.from("comm_consents").insert({ contact_id: String(b.contactId), channel: String(b.channel), purpose: String(b.purpose), granted_at: String(b.grantedAt || now), source: String(b.source), evidence: String(b.evidence), recorded_by: auth.userId }).select("id").single();
        if (error) return bad(error.message); await audit(db, auth.userId, "CONSENT_RECORDED", String(data.id), { channel: b.channel, purpose: b.purpose }); return NextResponse.json({ id: data.id });
      }
      case "file-availability": {
        const deny = need("compose"); if (deny) return deny;
        const { error } = await db.from("comm_files").update({ available: Boolean(b.available) }).eq("id", String(b.id)).eq("version", Number(b.version));
        if (error) return bad(error.message); return NextResponse.json({ ok: true });
      }
      default: return bad("Unknown action.");
    }
  } catch (e) { return bad(e instanceof Error ? e.message : String(e), 500); }
}

/** Upload a file or a new version of one (multipart: file, id?, ownerContactId?). Type is checked by content. */
async function upload(request: NextRequest, db: Db, userId: string, role: string | null) {
  if (!can(role, "compose")) return bad("Your role cannot upload files.", 403);
  const form = await request.formData(), f = form.get("file");
  if (!(f instanceof File)) return bad("Choose a file.");
  const bytes = new Uint8Array(await f.arrayBuffer()), chk = checkFile(f.name, bytes);
  if (!chk.ok) return bad(chk.error, 422);
  const id = String(form.get("id") || "") || "f-" + chk.sha256.slice(0, 12);
  const { data: last } = await db.from("comm_files").select("version").eq("id", id).order("version", { ascending: false }).limit(1);
  const version = Number(last?.[0]?.version || 0) + 1, owner = String(form.get("ownerContactId") || "") || null;
  const { error } = await db.from("comm_files").insert({ id, version, name: f.name.slice(0, 160), mime: chk.mime, size: chk.size, sha256: chk.sha256, owner_contact_id: owner, content: "\\x" + Buffer.from(bytes).toString("hex"), created_by: userId });
  if (error) return bad(error.message);
  await audit(db, userId, "FILE_UPLOADED", id, { version, size: chk.size, personal: Boolean(owner) });
  return NextResponse.json({ id, version, name: f.name, mime: chk.mime, size: chk.size, sha256: chk.sha256, ownerContactId: owner || undefined });
}

/**
 * One click from Follow-up & Campaigns → Email / WhatsApp → Automate: "Send test to me", "Blast now" or "Schedule".
 * Builds an approved, active campaign (approver = the person clicking; owner decision 2026-11-29) and, for test / now,
 * plans it at once; e-mail is handed to the Power Automate flow in the same request, WhatsApp is picked up by the
 * relay within a minute. `audience: "imds"` = every IMDS supplier with outstanding parts (refreshed on each run).
 */
async function quickSend(b: Body, db: Db, userId: string, role: string | null, email: string | null) {
  if (!["admin", "preparer", "reviewer"].includes(role || "")) return bad("Admin, preparer or reviewer role is required to send.", 403);
  const admin = createAdminClient(); if (!admin) return bad("SUPABASE_SERVICE_ROLE_KEY is not set on the server.", 503);
  const channel = b.channel === "whatsapp" ? "whatsapp" : "email", scope = (["tracker", "judgement", "custom"].includes(String(b.scope)) ? b.scope : "custom") as QuickInput["scope"];
  const mode = (["test", "now", "schedule"].includes(String(b.mode)) ? b.mode : "now") as QuickInput["mode"];
  if (channel === "whatsapp") {
    const m = await waModeFor(admin);
    if (m === "off") return bad("Set up the WhatsApp sender first (WhatsApp → Automate → step 1). Nothing was sent.", 409);
    if (m === "cloud") return bad("The official WhatsApp Cloud API only sends provider-approved templates; use the WA Relay for free text. Nothing was sent.", 409);
  } else if (!emailProvider()) return bad("The Power Automate e-mail flow is not set (POWER_AUTOMATE_EMAIL_URL in Vercel). Use Manual meanwhile. Nothing was sent.", 409);
  let recipients = (Array.isArray(b.recipients) ? b.recipients : []) as QuickInput["recipients"];
  const source = (b.source === "imds" || b.source === "judgement" ? b.source : b.audience === "imds" ? "imds" : undefined) as QuickInput["source"];
  if (source) {
    // Refresh the live list now, so a test / blast uses today's parts and the preview matches what is sent.
    const live = source === "imds" ? (await (await import("@/lib/comm/imds-sync")).syncImdsContacts(admin)).contacts : await (await import("@/lib/comm/judgement-sync")).syncJudgementContacts(admin);
    const usable = live.filter((r) => (channel === "email" ? r.email : r.phone));
    if (!usable.length) return bad(`Nobody in this list has ${channel === "email" ? "an e-mail address" : "a WhatsApp number"} yet (add it in the Tracker Directory / supplier PICs). Nothing was sent.`, 422);
    recipients = usable.map((r) => ({ name: r.name, address: String(channel === "email" ? r.email : r.phone), values: r.attributes, id: r.id }));
  }
  let q;
  const senders = parseSenders(process.env.FOLLOWUP_SENDERS), sender = channel === "email" && b.sender ? senders.find((x) => x.email === String(b.sender))?.email : undefined;
  if (channel === "email" && b.sender && !sender) return bad("That sender mailbox is not on the allowed list (FOLLOWUP_SENDERS). Nothing was sent.", 422);
  try { q = buildQuick({ scope, channel, mode, name: String(b.name || ""), subject: String(b.subject || ""), body: String(b.body || ""), recipients, files: (b.files as FileRef[]) || [], testTo: String(b.testTo || (channel === "email" ? email || "" : "")), schedule: b.schedule as QuickInput["schedule"],
    source: source && b.live !== false ? source : undefined, urgent: Boolean(b.urgent), safety: (b.safety as QuickInput["safety"]) || undefined, sender, blankMissing: Boolean(b.blankMissing), defaults: b.defaults && typeof b.defaults === "object" ? (b.defaults as Record<string, string>) : undefined }, userId, new Date()); }
  catch (e) { return bad(e instanceof Error ? e.message : String(e), 422); }
  // IMDS suppliers keep their stable ids so a recurring run refreshes their parts; other contacts are upserted.
  const imdsIds = new Map(recipients.filter((r) => (r as { id?: string }).id).map((r) => [normalizeAddress(channel, r.address), String((r as { id?: string }).id)]));
  const contacts = q.contacts.map((c) => { const id = mode !== "test" ? imdsIds.get(String(c.email || c.phone)) : undefined; return id ? { ...c, id } : c; });
  const fresh = contacts.filter((c) => !c.id.startsWith("imds:") && !c.id.startsWith("judgement:"));
  if (fresh.length) { const { error } = await admin.from("comm_contacts").upsert(fresh.map((c) => ({ id: c.id, name: c.name, email: c.email || null, phone: c.phone || null, attributes: c.attributes, source: c.source })), { onConflict: "id" }); if (error) return bad(error.message); }
  const tplPurpose = purposeOf(scope, channel);
  const { data: t, error: te } = await admin.from("comm_templates").insert({ name: q.templateName, purpose: tplPurpose, channel, created_by: userId }).select("id").single();
  if (te || !t) return bad(te?.message || "Could not save the message.");
  const { data: r, error: re } = await admin.from("comm_template_revisions").insert({ template_id: t.id, rev: 1, language: "en", content: q.revision.content, variables: q.revision.variables, status: "approved", created_by: userId, approved_by: userId, approved_at: q.revision.approvedAt }).select("id").single();
  if (re || !r) return bad(/comm_rev_four_eyes/.test(re?.message || "") ? "Run supabase/migrations/20261130010000_comm_single_approver.sql first." : re?.message || "Could not save the message.");
  const base: Campaign = { ...q.campaign, id: "", templateId: String(t.id), revisionId: String(r.id), purpose: q.purpose, audience: q.campaign.audience.source ? q.campaign.audience : { contactIds: contacts.map((c) => c.id) } };
  const rev: TemplateRevision = { ...q.revision, id: String(r.id), templateId: String(t.id) };
  const approval = approve(base, rev, userId, new Date().toISOString(), { providerCheck: false });
  const { data: c, error: ce } = await admin.from("comm_campaigns").insert({ name: base.name, purpose: base.purpose, channel, language: "en", sender: base.sender, template_id: t.id, revision_id: r.id, audience: base.audience, shared_files: base.sharedFiles, personal_files: {}, schedule: base.schedule, limits: base.limits, values: base.values || {}, status: "active", approval, created_by: userId }).select("id").single();
  if (ce || !c) return bad(ce?.message || "Could not create the send.");
  await audit(db, userId, mode === "test" ? "QUICK_TEST" : mode === "now" ? "QUICK_BLAST" : "QUICK_SCHEDULED", String(c.id), { scope, channel, recipients: contacts.length, files: base.sharedFiles.length });
  if (b.replaces) await admin.from("comm_campaigns").update({ status: "stopped", updated_at: new Date().toISOString() }).eq("id", String(b.replaces)).in("status", ["active", "paused", "approved", "draft"]);
  if (mode === "schedule") return NextResponse.json({ campaignId: c.id, scheduled: true, recipients: base.audience.source ? recipients.length : contacts.length, live: Boolean(base.audience.source) });
  const store = new SupabaseStore(admin), now = new Date();
  const plan = await planRun(store, String(c.id), now.toISOString(), now, {});
  await admin.from("comm_campaigns").update({ status: "completed", updated_at: now.toISOString() }).eq("id", c.id);
  const names = new Map([...contacts.map((x) => [x.id, x.name] as const), ...recipients.map((x) => [String((x as { id?: string }).id || ""), x.name] as const)]);
  const skipped = plan.skipped.map((s) => ({ name: names.get(s.contactId) || s.contactId, reason: s.reason }));
  let report = null;
  if (channel === "email" && plan.queued) report = await workOnce(store, emailProvider()!, { channel: "email", now: () => new Date(), leaseMs: 120_000, batch: Math.min(plan.queued, 40), maxAttempts: 3, backoffMs: (n) => Math.min(3600_000, 60_000 * 2 ** n), fileBytes: (f) => store.fileBytes(f), emergencyStop: async () => process.env.COMM_EMERGENCY_STOP === "1" });
  return NextResponse.json({ campaignId: c.id, queued: plan.queued, skipped, report,
    note: channel === "email" ? `${report?.accepted ?? 0} handed off to the Power Automate flow (not a delivery confirmation)${plan.queued > 40 ? "; the rest go out with the next worker run" : ""}.`
      : `${plan.queued} queued for the WhatsApp relay. ${base.values?.__urgent ? "It starts within a minute, also outside working hours" : "It sends within the sender's hours"}, one by one with a random pause.` });
}
