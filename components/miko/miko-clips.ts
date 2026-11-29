import type { CatMood } from "@/components/cat-mascot";

export const MIKO_URL = "/miko/miko.glb";
/** Clips baked in miko.glb (loop, 30 fps): Idle 4 s, TailWag 2 s, LookAround 6 s, Wave 2.4 s. */
export const MIKO_CLIPS = ["Idle", "TailWag", "LookAround", "Wave"] as const;
export type MikoClip = (typeof MIKO_CLIPS)[number];

/** Which clip loops for each mood. Wave is also played once on tap. */
export function clipFor(mood: CatMood): MikoClip {
  switch (mood) {
    case "thinking": case "working": case "waiting": return "LookAround";
    case "success": case "celebrate": return "TailWag";
    default: return "Idle";
  }
}

/** WebGL available? (false on old browsers, blocked GPUs and in some test runners). Checked once; the probe
    context is released at once, because browsers allow only a few live WebGL contexts per page. */
let webgl: boolean | null = null;
export function canWebGL(): boolean {
  if (webgl != null) return webgl;
  try {
    const c = document.createElement("canvas");
    const ctx = (c.getContext("webgl2") || c.getContext("webgl")) as WebGLRenderingContext | null;
    webgl = Boolean(ctx);
    ctx?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch { webgl = false; }
  return webgl;
}
