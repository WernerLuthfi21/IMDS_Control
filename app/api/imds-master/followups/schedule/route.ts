import { NextRequest, NextResponse } from "next/server";
import { parseSenders, pickSender } from "@/lib/followup/payload";
import { getAuthContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { describe, nextRuns, noticeFor, sanitizeAutomation, wibSlot } from "@/lib/followup/schedule";
import { draftFor, loadContext, runAutomation } from "@/lib/followup/scheduled-run";
import { noticeTo, sendNotice, summarize } from "@/lib/followup/automation-notice";
import { listLibrary } from "@/lib/followup/library";
import { teamOf } from "@/lib/followup/team";
import { buildEml, emlFileName } from "@/lib/followup/eml";
import { buildSupplierEmailPayload, toHtml } from "@/lib/followup/payload";
import { flowConfig, postToFlow } from "@/lib/automation/flow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Follow-up → Automatic: automations with their next runs and reminders, readiness, file library and last runs. */
export async function GET() {
  const auth = await getAuthContext();
  if (!auth.userId) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!["admin", "preparer", "reviewer"].includes(auth.role || "")) return NextResponse.json({ error: "Preparer, reviewer or admin role required." }, { status: 403 });
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const ctx = await loadContext(supabase).catch(() => null);
  const now = new Date(), admin = createAdminClient();
  const { data: runs } = await (admin || supabase).from("audit_events").select("action,created_at,metadata").in("action", ["IMDS_FOLLOWUP_SCHEDULE_RUN", "IMDS_FOLLOWUP_SCHEDULE_NOTICE"]).order("created_at", { ascending: false }).limit(30);
  const flow = /^https:\/\//i.test(process.env.POWER_AUTOMATE_EMAIL_URL?.trim() || "") && Boolean(process.env.POWER_AUTOMATE_SECRET?.trim());
  const automations = (ctx?.cfg.automations || []).map((a) => {
    const next = nextRuns(a, now, 3);
    return { ...a, describe: describe(a), next: next.map((d) => d.toISOString()), noticeAt: a.notify.enabled && next[0] ? new Date(next[0].getTime() - a.notify.leadHours * 3600000).toISOString() : null, noticeTo: noticeTo(a, teamOf(ctx?.cfg)), nextSlot: next[0] ? wibSlot(next[0]).key : "" };
  });
  return NextResponse.json({
    automations, templates: (ctx?.cfg.templates || []).map((t) => ({ id: t.id, kind: t.kind, name: t.name })), defaults: ctx?.cfg.defaults || {},
    team: Object.entries(teamOf(ctx?.cfg)).map(([name, email]) => ({ name, email })), library: ctx ? listLibrary(ctx.lib) : [],
    now: now.toISOString(), ready: { cron: Boolean(process.env.CRON_SECRET?.trim()), serviceKey: Boolean(admin), flow },
    runs: (runs || []).map((r) => ({ kind: r.action === "IMDS_FOLLOWUP_SCHEDULE_NOTICE" ? "notice" : "run", at: r.created_at, ...(r.metadata as Record<string, unknown>) })),
    canRun: ["admin", "preparer"].includes(auth.role || ""), noticeNow: (ctx?.cfg.automations || []).some((a) => noticeFor(a, now) !== null)
  }, { headers: { "Cache-Control": "private, no-store" } });
}

/**
 * {action:"preview", automation}            what the next run would send, with every e-mail's text (nothing is sent)
 * {action:"draft", automation, supplier}     that e-mail as an Outlook draft (.eml) with its real attachments
 * {action:"notice-test", automation}         sends the reminder now, only to the TMMIN PIC(s) of the automation
 * {action:"sample-to-me", automation}     one real e-mail of the run, only to the signed-in user ([TEST])
 * {action:"run-now", id}                     sends the SAVED automation now (admin / preparer)
 * Preview, draft and notice-test may use the automation on screen (not saved yet).
 */
export async function POST(request: NextRequest) {
  const auth = await getAuthContext();
  if (!auth.userId) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const body = await request.json().catch(() => null) as { action?: string; automation?: unknown; supplier?: string; id?: string; to?: unknown } | null;
  const action = String(body?.action || "");
  const editor = ["admin", "preparer"].includes(auth.role || "");
  if (!editor && !(auth.role === "reviewer" && (action === "preview" || action === "draft"))) return NextResponse.json({ error: "Admin or preparer role is required." }, { status: 403 });
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const now = new Date();
  try {
    const ctx = await loadContext(supabase);
    if (action === "run-now") {
      const a = ctx.cfg.automations.find((x) => x.id === body?.id);
      if (!a) return NextResponse.json({ error: "Save the automation first." }, { status: 404 });
      const r = await runAutomation(supabase, a, { now, dryRun: false, actorId: auth.userId, budgetMs: 250_000 }, ctx);
      await supabase.from("audit_events").insert({ actor_id: auth.userId, action: "IMDS_FOLLOWUP_SCHEDULE_RUN", entity_type: "imds_tracker_schedule", metadata: summarize(a, r, true) });
      return NextResponse.json(r);
    }
    const a = sanitizeAutomation(body?.automation);
    const runAt = nextRuns({ ...a, enabled: true }, now, 1)[0] || now;
    if (action === "preview") return NextResponse.json({ ...(await runAutomation(supabase, a, { now: runAt, dryRun: true, actorId: auth.userId, withBodies: true, slot: wibSlot(runAt).key }, ctx)), runAt: runAt.toISOString() });
    if (action === "draft") {
      const d = await draftFor(ctx, a, String(body?.supplier || ""), runAt);
      if (!d) return NextResponse.json({ error: "That e-mail is not in this run." }, { status: 404 });
      const eml = buildEml({ to: d.plan.to, cc: d.plan.cc, subject: d.plan.subject, body: d.plan.body || "", attachments: d.attachments, html: toHtml(d.plan.body || "", ctx.cfg.font) });
      if (Buffer.byteLength(eml) > 4_000_000) return NextResponse.json({ error: "This draft is larger than 4 MB to download. The automation itself can still send it (limit 10 MB)." }, { status: 413 });
      return NextResponse.json({ fileName: emlFileName(d.plan.supplier), eml: Buffer.from(eml, "utf8").toString("base64"), attachments: d.attachments.map((x) => ({ name: x.name, size: Math.floor(x.contentBytes.length * 3 / 4) })) });
    }
    if (action === "sample-to-me") {
      // One real e-mail of this run (first supplier, real attachments) sent only to the signed-in user, marked [TEST].
      const preview = await runAutomation(supabase, a, { now: runAt, dryRun: true, actorId: auth.userId, slot: wibSlot(runAt).key }, ctx);
      // Which supplier's e-mail: the one picked on screen, else the first of the run.
      const first = preview.planned.find((p) => !p.skip && (!body?.supplier || p.supplier === body.supplier)) || (body?.supplier ? null : preview.planned.find((p) => !p.skip));
      if (!first) return NextResponse.json({ error: body?.supplier ? `${body.supplier} is not in this run (no outstanding parts or no e-mail address).` : "Nobody would receive this run, so there is no sample to send." }, { status: 404 });
      // Where the test goes: the addresses typed on screen (up to 5), else the signed-in user. Never the supplier.
      const typed = [...new Set((Array.isArray(body?.to) ? body!.to : String(body?.to ?? "").split(/[;,\s]+/)).map((x) => String(x).trim()).filter(Boolean))];
      const badTo = typed.filter((x) => !/^[^@\s;,<>]+@[^@\s;,<>]+\.[^@\s;,<>]+$/.test(x));
      if (badTo.length) return NextResponse.json({ error: "Not an e-mail address: " + badTo.join(", ") }, { status: 400 });
      if (typed.length > 5) return NextResponse.json({ error: "A test goes to at most 5 addresses." }, { status: 400 });
      const d = await draftFor(ctx, a, first.supplier, runAt);
      const cfg = flowConfig();
      if (!d) return NextResponse.json({ error: "That e-mail is not in this run." }, { status: 404 });
      if (!cfg.emailUrl) return NextResponse.json({ error: "The Power Automate e-mail flow is not set (POWER_AUTOMATE_EMAIL_URL). Use Outlook draft meanwhile." }, { status: 409 });
      const testTo = typed.length ? typed : auth.email ? [auth.email] : [];
      if (!testTo.length) return NextResponse.json({ error: "Type where the test goes (your account has no e-mail address)." }, { status: 400 });
      const sender = pickSender(parseSenders(process.env.FOLLOWUP_SENDERS), teamOf(ctx.cfg)[a.sender] || "");
      const payload = buildSupplierEmailPayload({ source: "tracker", supplierCode: d.plan.code, supplierName: d.plan.supplier, to: testTo, cc: [], sender, subject: "[TEST] " + d.plan.subject, body: d.plan.body || "", attachments: d.attachments, metadata: { partCount: d.plan.parts, projects: [], items: d.plan.parts }, font: ctx.cfg.font });
      const r = await postToFlow(cfg.emailUrl, cfg.secret, payload);
      await supabase.from("audit_events").insert({ actor_id: auth.userId, action: "IMDS_FOLLOWUP_SAMPLE_TO_ME", entity_type: "imds_tracker_schedule", metadata: { automation: a.id, supplier: first.supplier, ok: r.ok, to: testTo } });
      return NextResponse.json({ ok: r.ok, to: testTo.join(", "), from: sender?.email || "the flow’s mailbox", attachments: d.attachments.map((x) => x.name), supplier: first.supplier, error: r.error, note: r.handedOff ? "Handed off to the flow (HTTP 202); check your inbox in a minute." : undefined }, { status: r.ok ? 200 : 502 });
    }
    if (action === "notice-test") {
      const preview = await runAutomation(supabase, a, { now: runAt, dryRun: true, actorId: auth.userId, slot: wibSlot(runAt).key }, ctx);
      const n = await sendNotice(a, preview, runAt, undefined, teamOf(ctx.cfg));
      await supabase.from("audit_events").insert({ actor_id: auth.userId, action: "IMDS_FOLLOWUP_SCHEDULE_NOTICE", entity_type: "imds_tracker_schedule", metadata: { automation: a.id, name: a.name, test: true, to: n.to, ok: n.ok, error: n.error || null } });
      return NextResponse.json(n, { status: n.ok ? 200 : 502 });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
