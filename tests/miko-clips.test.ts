import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { clipFor, MIKO_CLIPS } from "@/components/miko/miko-clips";

describe("Miko 3D", () => {
  it("maps every mood to a clip baked in the model", () => {
    for (const m of ["idle", "working", "thinking", "success", "waiting", "alert", "error", "celebrate", "empty"] as const) expect(MIKO_CLIPS).toContain(clipFor(m));
    expect(clipFor("thinking")).toBe("LookAround");
    expect(clipFor("celebrate")).toBe("TailWag");
  });
  it("the GLB in public/ has those clips and the Head / Neck bones", () => {
    const b = readFileSync("public/miko/miko.glb");
    expect(b.toString("ascii", 0, 4)).toBe("glTF");
    const len = b.readUInt32LE(12), j = JSON.parse(b.toString("utf8", 20, 20 + len));
    expect(j.animations.map((a: { name: string }) => a.name).sort()).toEqual([...MIKO_CLIPS].sort());
    const names = j.nodes.map((n: { name?: string }) => n.name);
    expect(names).toEqual(expect.arrayContaining(["Head", "Neck", "Tail_01"]));
    expect(j.extensionsUsed || []).not.toContain("KHR_draco_mesh_compression"); // loaded without a decoder from a CDN
  });
});
