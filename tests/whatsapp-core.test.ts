import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The Tracker's WhatsApp helpers are plain browser JS (injected into the Tracker page); load the same file here.
type Core = {
  normPhone(v: unknown): string; splitPhones(v: unknown): string[]; isMobile(d: string): boolean; mask(d: string): string;
  recipients(e: unknown, o?: { fallbackMid?: boolean }): Array<{ phone: string; name: string; role: string; group: string; mobile: boolean }>;
  pick<T extends { mobile: boolean }>(l: T[], mode: string): T[]; fill(t: string, c: Record<string, unknown>): string;
  partList(p: unknown[], max?: number, f?: (d: Date) => string): string; link(p: string, t: string, w: string): string; clip(t: string): string;
  daysSince(iso: string, now?: number): number | null; MAX_TEXT: number;
};
const src = readFileSync(join(process.cwd(), "private", "whatsapp-core.js"), "utf8");
const WA = new Function(src + "\nreturn WA_CORE;")() as Core;

// FIXTURE numbers and names (invented).
describe("WhatsApp numbers", () => {
  it("normalises Indonesian numbers to international digits", () => {
    expect(WA.normPhone("0812-3456-7890")).toBe("6281234567890");
    expect(WA.normPhone("+62 812 3456 7890")).toBe("6281234567890");
    expect(WA.normPhone("62812 3456 7890")).toBe("6281234567890");
    expect(WA.normPhone("812 3456 7890")).toBe("6281234567890");
    expect(WA.normPhone("+62 (0)812 3456 7890")).toBe("6281234567890");
    expect(WA.normPhone("(021) 8899 7766 ext 123")).toBe("622188997766");
    expect(WA.normPhone("+65 8123 4567")).toBe("6581234567");
    expect(WA.normPhone("12345")).toBe("");
    expect(WA.normPhone("")).toBe("");
    expect(WA.normPhone("n/a")).toBe("");
  });
  it("splits cells with several numbers and drops duplicates", () => {
    expect(WA.splitPhones("0812-1111-2222 / 0813 3333 4444; +62 812 1111 2222")).toEqual(["6281211112222", "6281333334444"]);
    expect(WA.splitPhones("0812 1111 2222 atau 0813 3333 4444")).toEqual(["6281211112222", "6281333334444"]);
  });
  it("flags landlines and masks numbers for logs", () => {
    expect(WA.isMobile("6281234567890")).toBe(true);
    expect(WA.isMobile("622188997766")).toBe(false);
    expect(WA.mask("6281234567890")).toBe("+62812•••890");
  });
});

describe("recipients from the Directory (FIXTURE)", () => {
  const entry = { f: { pic1_name: "Rina", pic1_phone: "0812 1111 2222", pic2_name: "Budi", pic2_phone: "(021) 555 1234", staff_name: "Sari", staff_phone: "0813 9999 0000" },
    x: [{ name: "Dewi", phone: "0812 1111 2222", role: "to" }, { name: "Andi", phone: "0815 2222 3333", role: "to" }, { name: "Cc only", phone: "0817 0000 1111", role: "cc" }] };
  it("uses PICs and To contacts, once per number, never CC-only contacts", () => {
    const r = WA.recipients(entry);
    expect(r.map((x) => x.phone)).toEqual(["6281211112222", "62215551234", "6281522223333"]);
    expect(r[1].mobile).toBe(false);
  });
  it("falls back to marketing staff only when no PIC number exists, and only if allowed", () => {
    const e = { f: { pic1_name: "No phone", staff_name: "Sari", staff_phone: "0813 9999 0000", gm_phone: "0811 0000 0000" } };
    expect(WA.recipients(e).map((x) => [x.phone, x.group])).toEqual([["6281399990000", "mid"]]);
    expect(WA.recipients(e, { fallbackMid: false })).toEqual([]);
    expect(WA.recipients({ f: { gm_phone: "0811 0000 0001" } }).map((x) => x.phone)).toEqual(["6281100000001"]);
  });
  it("picks the first mobile number, or every mobile number", () => {
    const r = WA.recipients(entry);
    expect(WA.pick(r, "first").map((x) => x.phone)).toEqual(["6281211112222"]);
    expect(WA.pick(r, "all").map((x) => x.phone)).toEqual(["6281211112222", "6281522223333"]);
    const land = WA.recipients({ f: { pic1_phone: "(021) 555 1234" } });
    expect(WA.pick(land, "first").map((x) => x.phone)).toEqual(["62215551234"]);
  });
});

describe("messages and links", () => {
  it("fills placeholders and leaves unknown ones visible", () => {
    expect(WA.fill("Hi {name}, {count} part(s) of {Supplier}. {nope}", { name: "Rina", count: 3, supplier: "PT FIXTURE" })).toBe("Hi Rina, 3 part(s) of PT FIXTURE. {nope}");
  });
  it("lists parts with a cap and marks rejected / past due", () => {
    const parts = Array.from({ length: 4 }, (_, i) => ({ partNo: "FX-" + i, partName: "PART", model: "737D", status: i === 0 ? "rejected" : "missing", pastDue: i === 1 }));
    const t = WA.partList(parts, 3);
    expect(t.split("\n")).toHaveLength(4);
    expect(t).toContain("1. FX-0 · PART · 737D · *REJECTED, please resubmit*");
    expect(t).toContain("*past due*");
    expect(t).toContain("…and 1 more");
  });
  it("builds wa.me, WhatsApp Web and app links with encoded text", () => {
    expect(WA.link("6281234567890", "Halo & terima kasih", "link")).toBe("https://wa.me/6281234567890?text=Halo%20%26%20terima%20kasih");
    expect(WA.link("6281234567890", "x", "web")).toBe("https://web.whatsapp.com/send?phone=6281234567890&text=x");
    expect(WA.link("6281234567890", "x", "app")).toBe("whatsapp://send?phone=6281234567890&text=x");
    expect(WA.clip("a".repeat(WA.MAX_TEXT + 50))).toHaveLength(WA.MAX_TEXT);
  });
  it("counts days since the last message", () => {
    expect(WA.daysSince("2026-11-26T00:00:00Z", Date.parse("2026-11-29T05:00:00Z"))).toBe(3);
    expect(WA.daysSince("", 0)).toBeNull();
  });
});

describe("React and legacy share one WhatsApp core", () => {
  it("the typed module is the same code as the injected script", async () => {
    const { WA: typed } = await import("@/lib/followup/whatsapp-core");
    expect(typed.normPhone("0812-3456-7890")).toBe(WA.normPhone("0812-3456-7890"));
    expect(typed.TEMPLATES.map((t) => t.id)).toEqual(["id-followup", "en-followup", "id-short"]);
  });
});
