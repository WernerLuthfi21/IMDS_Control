"use client";
import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { CatMascot, type CatMood } from "@/components/cat-mascot";
import { canWebGL } from "@/components/miko/miko-clips";

const MikoCanvas = dynamic(() => import("@/components/miko/miko-canvas"), { ssr: false, loading: () => null });

class Fallback extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.warn("Miko 3D unavailable, showing the 2D Miko.", e); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

/**
 * Miko, the Judgement mascot, in 3D. The SVG Miko shows until the model is ready, and stays when WebGL is not
 * available or the model fails. Animation pauses when Miko is off screen or the tab is hidden; with reduced
 * motion Miko is drawn once in the resting pose.
 */
export function Miko3D({ mood, size, look = { x: 0, y: 0 }, wave = 0 }: { mood: CatMood; size: number; look?: { x: number; y: number }; wave?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [gl, setGl] = useState<boolean | null>(null);
  const [still, setStill] = useState(false);
  const [active, setActive] = useState(true);
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  useEffect(() => {
    setGl(canWebGL());
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const upd = () => setStill(Boolean(mq?.matches)); upd(); mq?.addEventListener?.("change", upd);
    let onScreen = true;
    const sync = () => setActive(onScreen && !document.hidden);
    const io = typeof IntersectionObserver === "function" && ref.current ? new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; sync(); }) : null;
    if (io && ref.current) io.observe(ref.current);
    document.addEventListener("visibilitychange", sync);
    return () => { mq?.removeEventListener?.("change", upd); io?.disconnect(); document.removeEventListener("visibilitychange", sync); };
  }, []);
  const svg = <CatMascot mood={mood} size={size} look={look}/>;
  return <span ref={ref} className="miko-3d" style={{ width: size, height: size }} aria-hidden="true" data-miko={gl ? (ready ? "3d" : "loading") : "svg"}>
    {gl ? <Fallback fallback={svg}>{!ready && <span className="miko-3d-under">{svg}</span>}<MikoCanvas mood={mood} look={look} wave={wave} still={still} active={active} onReady={onReady}/></Fallback> : svg}
  </span>;
}
