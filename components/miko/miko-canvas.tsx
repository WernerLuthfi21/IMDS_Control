"use client";
import { Suspense, useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { ContactShadows, useAnimations, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { CatMood } from "@/components/cat-mascot";
import { clipFor, MIKO_URL } from "@/components/miko/miko-clips";

/**
 * Miko in 3D (rigged GLB, public/miko/miko.glb): plays the clip that fits the mood, turns the head towards the
 * pointer on top of the clip, and waves once when tapped. Loaded only on the client, behind <Miko3D/>.
 */
type Props = { mood: CatMood; look: { x: number; y: number }; wave: number; still: boolean; active: boolean; onReady?: () => void };

function Model({ mood, look, wave, still, onReady }: Omit<Props, "active">) {
  const { scene, animations } = useGLTF(MIKO_URL, false);
  // A skinned mesh must be cloned with its skeleton, so several Mikos on one page animate independently.
  const model = useMemo(() => { const c = cloneSkinned(scene); c.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.frustumCulled = false; }); return c; }, [scene]);
  const group = useRef<THREE.Group>(null);
  const head = useMemo(() => model.getObjectByName("Head") || null, [model]);
  const neck = useMemo(() => model.getObjectByName("Neck") || null, [model]);
  // Registered before useAnimations: back to the rest pose (identity, see RIG notes) so a clip without head
  // tracks (TailWag) does not keep the turn of the previous frame.
  useFrame(() => { head?.quaternion.identity(); neck?.quaternion.identity(); });
  const { actions, mixer } = useAnimations(animations, group);
  const current = useRef<string>("");
  const smooth = useRef({ x: 0, y: 0 });
  const lookRef = useRef(look); lookRef.current = look;

  useEffect(() => { onReady?.(); }, [onReady]);
  // Mood → looping clip, cross-faded.
  useEffect(() => {
    const name = clipFor(mood), next = actions[name];
    if (!next) return;
    if (still) { mixer.stopAllAction(); next.reset().play(); next.paused = true; current.current = name; return; }
    const prev = current.current && current.current !== name ? actions[current.current] : null;
    next.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.35).play();
    prev?.fadeOut(0.35);
    current.current = name;
  }, [mood, actions, mixer, still]);

  // Tap → wave once, then back to the mood clip.
  useEffect(() => {
    if (!wave || still) return;
    const w = actions.Wave, base = actions[current.current];
    if (!w || current.current === "Wave") return;
    w.reset().setLoop(THREE.LoopOnce, 1).fadeIn(0.2).play(); w.clampWhenFinished = true;
    base?.fadeOut(0.2);
    const done = (e: { action: THREE.AnimationAction }) => { if (e.action !== w) return; w.fadeOut(0.3); base?.reset().fadeIn(0.3).play(); };
    mixer.addEventListener("finished", done);
    return () => mixer.removeEventListener("finished", done);
  }, [wave, actions, mixer, still]);

  // Runs after useAnimations' mixer update (registered later): adds the pointer turn on top of the clip.
  useFrame((_, dt) => {
    const k = 1 - Math.exp(-dt * 6), t = lookRef.current;
    smooth.current.x += (t.x - smooth.current.x) * k; smooth.current.y += (t.y - smooth.current.y) * k;
    if (head) { head.rotation.y += smooth.current.x * 0.45; head.rotation.x += smooth.current.y * 0.22; }
    if (neck) neck.rotation.y += smooth.current.x * 0.15;
    if (group.current) group.current.rotation.y = smooth.current.x * 0.25;
  });

  return <group ref={group} position={[0.035, -0.02, 0]}><primitive object={model}/></group>;
}

export default function MikoCanvas({ mood, look, wave, still, active, onReady }: Props) {
  return <Canvas className="miko-canvas" dpr={[1, 2]} frameloop={still ? "demand" : active ? "always" : "never"}
    camera={{ fov: 28, position: [0, 0.12, 4.3], near: 0.1, far: 20 }}
    gl={{ alpha: true, antialias: true, powerPreference: "low-power", preserveDrawingBuffer: false }}
    onCreated={({ gl }) => { gl.toneMapping = THREE.ACESFilmicToneMapping; gl.outputColorSpace = THREE.SRGBColorSpace; }}>
    <hemisphereLight args={["#fff8ff", "#3a2c5c", 1.25]}/>
    <directionalLight position={[2.2, 3, 3.2]} intensity={2.2}/>
    <directionalLight position={[-3, 1.4, -2]} intensity={0.9} color="#c9b6ff"/>
    <Suspense fallback={null}>
      <Model mood={mood} look={look} wave={wave} still={still} onReady={onReady}/>
    </Suspense>
    <ContactShadows position={[0, -0.96, 0]} opacity={0.35} scale={2.6} blur={2.4} far={1.2} frames={still ? 1 : Infinity} resolution={256}/>
  </Canvas>;
}

useGLTF.preload(MIKO_URL, false);
