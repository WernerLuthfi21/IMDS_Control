import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { buildQuick } from "@/lib/comm/quick";
import { approve } from "@/lib/comm/approval";
import { chunkOf, CHUNK_BYTES } from "@/lib/comm/relay-queue";
import type { TemplateRevision } from "@/lib/comm/types";

const NOW = new Date("2026-12-01T04:00:00Z");

describe("WA relay protocol 2", () => {
  it("over the daily limit only tests are handed over; blasts wait for tomorrow (not dropped)", async () => {
    const { MemoryStore } = await import("@/lib/comm/store");
    const { planRun, prepareBatch, emptyReport } = await import("@/lib/comm/outbox");
    const { RELAY_CAPS } = await import("@/lib/comm/relay");
    const s = new MemoryStore();
    const mk = (id: string, mode: "now" | "test") => {
      const q = buildQuick({ scope: "custom", channel: "whatsapp", mode, name: id, body: "Halo {name}", recipients: [{ name: id, address: mode === "test" ? "081200000001" : "081200000002" }], testTo: "081200000001", urgent: true }, "u", NOW);
      const rev = { ...q.revision, id: "r-" + id, templateId: "t" } as TemplateRevision, c = { ...q.campaign, id, templateId: "t", revisionId: rev.id };
      c.approval = approve(c, rev, "u", NOW.toISOString(), { providerCheck: false });
      s.revisions.set(rev.id, rev); s.campaigns.set(id, c); q.contacts.forEach((p) => s.people.set(p.id, p));
    };
    mk("blast", "now"); mk("test", "test");
    for (const id of ["blast", "test"]) await planRun(s, id, NOW.toISOString(), NOW);
    const out = await prepareBatch(s, RELAY_CAPS, { channel: "whatsapp", testsOnly: true, now: () => NOW, leaseMs: 60_000, batch: 10, maxAttempts: 3, backoffMs: () => 1 }, emptyReport());
    expect(out.map((p) => p.campaign.id)).toEqual(["test"]);
    expect([...s.jobs.values()].find((j) => j.campaignId === "blast")).toMatchObject({ status: "queued", reason: expect.stringContaining("limit") });
  });
  it("files are downloaded in chunks small enough for one answer", () => {
    const bytes = new Uint8Array(CHUNK_BYTES * 2 + 10).map((_, i) => i % 251);
    const parts: Buffer[] = []; let off: number | null = 0;
    while (off !== null) { const c = chunkOf(bytes, off); expect(c.base64.length).toBeLessThan(4_000_000); parts.push(Buffer.from(c.base64, "base64")); off = c.next; }
    expect(parts).toHaveLength(3);
    expect(Buffer.concat(parts).equals(Buffer.from(bytes))).toBe(true);
  });
  it("the bot downloads files, asks before sending, sends photos as photos, and keeps at most 60 a day", () => {
    const bot = readFileSync("tools/wa-relay/index.mjs", "utf8");
    expect(bot).toMatch(/api\("claim", \{ limit: 1, proto: PROTO/);
    expect(bot).toMatch(/api\("sending"/);
    expect(bot.indexOf('api("sending"')).toBeLessThan(bot.indexOf("started = true"));
    expect(bot).toMatch(/\{ image: f\.buf/);
    expect(bot).toMatch(/Math\.min\(60/);
  });
});

describe("stuck hand-offs from before bot 2.4 can be cancelled, deleted and sent again", () => {
  it("cancel turns them into 'never confirmed', delete is not blocked, Send again re-queues them", async () => {
    const { cancelCampaign, sendingNow, resendUnconfirmed } = await import("@/lib/comm/cleanup");
    const { NEVER_CONFIRMED, SENDING } = await import("@/lib/comm/relay-queue");
    const old = new Date(Date.now() - 30 * 60_000).toISOString(), soon = new Date(Date.now() + 10 * 60_000).toISOString();
    const jobs: Record<string, unknown>[] = [
      { id: "a", campaign_id: "c", channel: "whatsapp", status: "handed_off", reason: null, updated_at: old, lease_until: soon, attempts: 1, history: [] },
      { id: "b", campaign_id: "c", channel: "whatsapp", status: "handed_off", reason: SENDING, updated_at: old, lease_until: soon, attempts: 1, history: [] },
    ];
    const attempts: Record<string, unknown>[] = [];
    const campaigns: Record<string, unknown>[] = [{ id: "c", status: "completed" }];
    // Tiny fake of the PostgREST builder (eq / in / lt / gt / limit / select / update / maybeSingle / count).
    const db = { from(t: string) {
      const rows = t === "comm_jobs" ? jobs : t === "comm_attempts" ? attempts : campaigns;
      let f: ((r: Record<string, unknown>) => boolean)[] = [], patch: Record<string, unknown> | null = null, head = false;
      const q: Record<string, unknown> = {
        select(_c?: string, o?: { head?: boolean }) { head = Boolean(o?.head); return q; }, update(p: Record<string, unknown>) { patch = p; return q; },
        eq(k: string, v: unknown) { f.push((r) => r[k] === v); return q; }, in(k: string, v: unknown[]) { f.push((r) => v.includes(r[k])); return q; },
        lt(k: string, v: string) { f.push((r) => String(r[k]) < v); return q; }, gt(k: string, v: string) { f.push((r) => String(r[k]) > v); return q; }, limit() { return q; },
        then(ok: (v: unknown) => void) { const hit = rows.filter((r) => f.every((g) => g(r))); if (patch) hit.forEach((r) => Object.assign(r, patch)); f = []; ok(head ? { count: hit.length } : { data: hit }); },
      };
      return q;
    } };
    await cancelCampaign(db as never, "c");
    expect(jobs[0]).toMatchObject({ status: "cancelled", reason: NEVER_CONFIRMED });
    expect(jobs[1].status).toBe("handed_off"); // really leaving now: left alone
    expect([...await sendingNow(db as never, ["c"])]).toEqual(["c"]);
    jobs[1].status = "accepted";
    expect([...await sendingNow(db as never, ["c"])]).toEqual([]);
    expect(await resendUnconfirmed(db as never, "c")).toBe(1);
    expect(jobs[0]).toMatchObject({ status: "queued", attempts: 0 });
  });
});
