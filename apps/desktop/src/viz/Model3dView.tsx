/**
 * Three.js renderer for "model3d" visualizations. Loaded lazily (dynamic import) so three is only
 * downloaded when a 3D visualization opens. Everything is built from primitives and a procedural
 * studio environment (RoomEnvironment); no external assets, HDRs or textures are fetched.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  CAMERA_LAG_S, closeness, DIM, explodeFor, explodeMoves, heroAt, inSilentBeat, LAND_AT, partDelays, soundKindFor,
} from "./cinematic";
import { playContact, setSfxEnabled, sfxEnabled } from "./sfx";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Model3dFrame, Model3dPart, Model3dScene, Settings, Visualization, VizQuality } from "../api/contract";
import { speak } from "../lib/voice";
import { safeFileName } from "./logic";
import { model3dStateAt, resolveWorldMatrices } from "./kinematics";

export interface Model3dViewProps {
  viz: Visualization;
  frameIndex: number;
  /** Fractional playback position (frame + progress to the next frame) for smooth motion. */
  getPosition?: () => number;
  playing?: boolean;
  readAloud: boolean;
  settings?: Partial<Settings> | null;
  onCanvas?: (c: HTMLCanvasElement | null) => void;
}

interface Built {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  meshes: Map<string, THREE.Mesh>;
  plane: THREE.Plane;
  disposables: { dispose: () => void }[];
}

export interface QualityProfile { shadows: number; pmrem: boolean; antialias: boolean; maxPixelRatio: number; segments: number }
export function qualityProfile(q: VizQuality | undefined): QualityProfile {
  if (q === "low") return { shadows: 0, pmrem: false, antialias: false, maxPixelRatio: 1, segments: 16 };
  if (q === "high") return { shadows: 2048, pmrem: true, antialias: true, maxPixelRatio: 2, segments: 64 };
  return { shadows: 1024, pmrem: true, antialias: false, maxPixelRatio: 1.5, segments: 32 };
}

/** Box with rounded, bevelled edges from a rounded-rect extrusion (three core only). */
function roundedBox(w: number, h: number, d: number, segs: number): THREE.BufferGeometry {
  const r = Math.min(w, h, d) * 0.12;
  const b = Math.max(0, Math.min(r * 0.8, d / 2 - 1e-3, w / 2 - 1e-3, h / 2 - 1e-3));
  const iw = Math.max(1e-3, w - 2 * b), ih = Math.max(1e-3, h - 2 * b);
  const rr = Math.min(r, iw / 2, ih / 2) * 0.6;
  const s = new THREE.Shape();
  const x = -iw / 2, y = -ih / 2;
  s.moveTo(x + rr, y);
  s.lineTo(x + iw - rr, y);
  s.quadraticCurveTo(x + iw, y, x + iw, y + rr);
  s.lineTo(x + iw, y + ih - rr);
  s.quadraticCurveTo(x + iw, y + ih, x + iw - rr, y + ih);
  s.lineTo(x + rr, y + ih);
  s.quadraticCurveTo(x, y + ih, x, y + ih - rr);
  s.lineTo(x, y + rr);
  s.quadraticCurveTo(x, y, x + rr, y);
  const g = new THREE.ExtrudeGeometry(s, {
    depth: Math.max(1e-3, d - 2 * b), bevelEnabled: b > 1e-3, bevelThickness: b, bevelSize: b,
    bevelSegments: Math.max(2, Math.round(segs / 12)), curveSegments: Math.max(4, Math.round(segs / 6)),
  });
  g.center();
  g.computeVertexNormals();
  return g;
}

export function geometryFor(p: Model3dPart, segs: number): THREE.BufferGeometry {
  const s = p.size ?? [];
  const n = (i: number, d: number) => (typeof s[i] === "number" && s[i] > 0 ? s[i] : d);
  const seg = Math.max(8, Math.min(128, Math.round(segs)));
  switch (p.shape) {
    case "sphere": return new THREE.SphereGeometry(n(0, 0.5), seg, Math.max(6, Math.round(seg / 2)));
    case "cylinder": return new THREE.CylinderGeometry(n(0, 0.5), n(0, 0.5), n(1, 1), seg, 1);
    case "cone": return new THREE.ConeGeometry(n(0, 0.5), n(1, 1), seg);
    case "torus": return new THREE.TorusGeometry(n(0, 0.6), n(1, 0.15), Math.max(8, Math.round(seg / 2)), seg * 2);
    default:
      return p.smooth ? roundedBox(n(0, 1), n(1, 1), n(2, 1), seg) : new THREE.BoxGeometry(n(0, 1), n(1, 1), n(2, 1));
  }
}

/** PBR material from part.material (defaults: metalness 0.1, roughness 0.6, opacity 1). */
export function materialFor(p: Model3dPart): THREE.MeshStandardMaterial {
  const m = p.material ?? {};
  const metalness = typeof m.metalness === "number" ? Math.max(0, Math.min(1, m.metalness)) : 0.1;
  const roughness = typeof m.roughness === "number" ? Math.max(0, Math.min(1, m.roughness)) : 0.6;
  const opacity = typeof m.opacity === "number" ? Math.max(0.05, Math.min(1, m.opacity)) : 1;
  const params = {
    color: new THREE.Color(p.color || "#999999"), metalness, roughness, side: THREE.DoubleSide,
    transparent: opacity < 1, opacity, depthWrite: opacity >= 1,
  };
  const mat = metalness > 0.5 || opacity < 1
    ? new THREE.MeshPhysicalMaterial({ ...params, clearcoat: metalness > 0.5 ? 0.3 : 0, clearcoatRoughness: 0.4 })
    : new THREE.MeshStandardMaterial(params);
  const base = m.emissive ? new THREE.Color(m.emissive) : new THREE.Color(0x000000);
  mat.emissive = base.clone();
  mat.userData.baseEmissive = base;
  mat.userData.baseEmissiveIntensity = m.emissive ? 0.6 : 0;
  mat.emissiveIntensity = mat.userData.baseEmissiveIntensity;
  return mat;
}

function gradientBackground(dark: boolean): THREE.Texture | THREE.Color {
  try {
    const c = document.createElement("canvas");
    c.width = 2;
    c.height = 256;
    const g = c.getContext("2d");
    if (!g) throw new Error("no 2d");
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, dark ? "#2a3240" : "#f9fbfd");
    grad.addColorStop(1, dark ? "#11151b" : "#d6dde6");
    g.fillStyle = grad;
    g.fillRect(0, 0, 2, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  } catch {
    return new THREE.Color(dark ? 0x161a20 : 0xeef1f5);
  }
}

const AXIS: Record<string, THREE.Vector3> = { x: new THREE.Vector3(-1, 0, 0), y: new THREE.Vector3(0, -1, 0), z: new THREE.Vector3(0, 0, -1) };

export default function Model3dView({ viz, frameIndex, getPosition, playing = false, readAloud, settings, onCanvas }: Model3dViewProps) {
  const scene3d = viz.scene as unknown as Model3dScene;
  const parts = useMemo(() => (Array.isArray(scene3d?.parts) ? scene3d.parts : []), [scene3d]);
  const frames = viz.frames as Model3dFrame[];
  const axis = scene3d?.cross_section_axis ?? "x";
  const prof = qualityProfile(viz.quality);
  const hostRef = useRef<HTMLDivElement>(null);
  const builtRef = useRef<Built | null>(null);
  const labelRefs = useRef(new Map<string, HTMLDivElement>());
  const lineRefs = useRef(new Map<string, SVGLineElement>());
  const [failed, setFailed] = useState<string | null>(null);
  const [exploded, setExploded] = useState(0);
  const [cutOn, setCutOn] = useState(false);
  const [cut, setCut] = useState(0);
  const [range, setRange] = useState<[number, number]>([-2, 2]);
  const [focus, setFocus] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<{ name: string; x: number; y: number } | null>(null);
  const [glbBusy, setGlbBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [captionParts, setCaptionParts] = useState<string[]>([]);
  const [director, setDirector] = useState(true);
  const [sfx, setSfx] = useState(sfxEnabled);

  // Live values read by the render loop (no React re-render per animation frame).
  const live = useRef({ exploded: 0, playing: false, getPosition, frameIndex, director: true });
  live.current = { exploded, playing, getPosition, frameIndex, director };
  const stepFrames = useMemo(() => (viz.steps ?? []).map((st) => st.frame).sort((a, b) => a - b), [viz.steps]);

  // Discrete frame state (focus / exploded / cut / captions); the learner can change them afterwards.
  const frame = frames[Math.max(0, Math.min(frames.length - 1, frameIndex))] as Model3dFrame | undefined;
  useEffect(() => {
    if (!frame) return;
    setFocus(frame.focus ?? null);
    setExploded(typeof frame.exploded === "number" ? Math.max(0, Math.min(1, frame.exploded)) : 0);
    setCaptionParts(Array.isArray(frame.caption_parts) ? frame.caption_parts.slice(0, 8) : []);
    if (frame.cut == null) setCutOn(false);
    else {
      setCutOn(true);
      setCut(frame.cut);
    }
  }, [frame]);

  // Build the scene once per visualization.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: prof.antialias, preserveDrawingBuffer: true });
    } catch (e) {
      setFailed("3D view is not available on this computer (WebGL failed). " + String((e as Error)?.message ?? ""));
      onCanvas?.(null);
      return;
    }
    const disposables: { dispose: () => void }[] = [];
    renderer.localClippingEnabled = true;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    if (prof.shadows && renderer.shadowMap) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    const width = host.clientWidth || 800;
    const height = Math.round((width * 9) / 16);
    renderer.setPixelRatio(Math.min(prof.maxPixelRatio, window.devicePixelRatio || 1));
    renderer.setSize(width, height);
    host.appendChild(renderer.domElement);
    onCanvas?.(renderer.domElement);

    const scene = new THREE.Scene();
    const dark = !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;
    const bg = gradientBackground(dark);
    scene.background = bg;
    if (bg instanceof THREE.Texture) disposables.push(bg);
    if (prof.pmrem) {
      try {
        const pmrem = new THREE.PMREMGenerator(renderer);
        const room = new RoomEnvironment();
        const env = pmrem.fromScene(room, 0.04).texture;
        scene.environment = env;
        scene.environmentIntensity = 0.6;
        disposables.push(env, pmrem);
        room.traverse((o) => {
          const m = o as THREE.Mesh;
          m.geometry?.dispose?.();
          (m.material as THREE.Material | undefined)?.dispose?.();
        });
      } catch {
        /* environment reflections are optional */
      }
    }
    // Studio lights: sky/ground hemisphere + key (soft shadows) + fill + rim.
    const hemi = new THREE.HemisphereLight(0xffffff, dark ? 0x202530 : 0xb8c0cc, prof.pmrem ? 0.6 : 1.1);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(5, 8, 6);
    if (prof.shadows) {
      key.castShadow = true;
      key.shadow.mapSize.set(prof.shadows, prof.shadows);
      key.shadow.radius = 4;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.02;
    }
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.7);
    fill.position.set(-6, 3, 4);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 1.2);
    rim.position.set(-2, 5, -7);
    scene.add(rim);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 500);
    const cam = Array.isArray(scene3d?.camera) && scene3d.camera.length === 3 ? scene3d.camera : [4, 3, 6];
    camera.position.set(cam[0], cam[1], cam[2]);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    const plane = new THREE.Plane(AXIS[axis] ?? AXIS.x, 0);
    const segs = typeof scene3d?.segments === "number" && scene3d.segments > 0 ? scene3d.segments : prof.segments;
    const meshes = new Map<string, THREE.Mesh>();
    for (const p of parts) {
      const mesh = new THREE.Mesh(geometryFor(p, segs), materialFor(p));
      const pos = p.position ?? [0, 0, 0];
      const rot = p.rotation ?? [0, 0, 0];
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.rotation.set(rot[0], rot[1], rot[2]);
      mesh.castShadow = !!prof.shadows;
      mesh.receiveShadow = !!prof.shadows;
      mesh.name = p.name;
      mesh.userData = { partId: p.id, explode: p.explode ?? [0, 0, 0] };
      scene.add(mesh);
      meshes.set(p.id, mesh);
    }
    const bbox = new THREE.Box3();
    for (const m of meshes.values()) bbox.expandByObject(m);
    const ax = axis === "y" ? "y" : axis === "z" ? "z" : "x";
    setRange(bbox.isEmpty() ? [-2, 2] : [bbox.min[ax] - 0.1, bbox.max[ax] + 0.1]);
    const center = bbox.isEmpty() ? new THREE.Vector3() : bbox.getCenter(new THREE.Vector3());
    controls.target.copy(center);
    // Soft contact-shadow ground just under the model.
    if (prof.shadows && !bbox.isEmpty()) {
      const size = bbox.getSize(new THREE.Vector3());
      const span = Math.max(size.x, size.z, 2) * 4;
      const groundMat = new THREE.ShadowMaterial({ opacity: dark ? 0.45 : 0.22 });
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(span, span), groundMat);
      ground.rotation.x = -Math.PI / 2;
      ground.position.set(center.x, bbox.min.y - 0.02 - size.y * 0.1, center.z);
      ground.receiveShadow = true;
      scene.add(ground);
      disposables.push(ground.geometry, groundMat);
      const r = Math.max(size.x, size.y, size.z) * 1.5 + 2;
      Object.assign(key.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.1, far: 40 });
      key.target.position.copy(center);
      scene.add(key.target);
      key.shadow.camera.updateProjectionMatrix();
    }
    builtRef.current = { renderer, scene, camera, controls, meshes, plane, disposables };

    // ---- Cinematic direction (presentation only; computed kinematics are untouched) ----
    const moves = explodeMoves(frames);
    const delays = partDelays(parts);
    const mags = new Map(parts.map((p) => [p.id, Math.hypot(...((p.explode ?? [0, 0, 0]) as number[]))]));
    const maxMag = Math.max(1e-6, ...mags.values());
    // Only the 4 parts that travel furthest make a sound, so a move is a short cascade, not a rattle.
    const soundParts = new Set([...mags.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).filter(([, m]) => m > 0).map(([id]) => id));
    const lastP = new Map<string, { move: number; p: number }>();
    // One bright spot on the hero: a spotlight that leads, while the other lights dim to ≤ 40%.
    const spot = new THREE.SpotLight(0xfff1dc, 0, 0, 0.35, 0.6, 0);
    spot.castShadow = !!prof.shadows;
    scene.add(spot, spot.target);
    const base = { hemi: hemi.intensity, key: key.intensity, fill: fill.intensity, rim: rim.intensity };
    let dimNow = 1;
    const sceneR = bbox.isEmpty() ? 2 : bbox.getBoundingSphere(new THREE.Sphere()).radius;
    const startDir = camera.position.clone().sub(center).normalize();
    const homeDist = camera.position.distanceTo(center);
    const wideDist = homeDist * 1.3;
    camera.position.copy(center).addScaledVector(startDir, wideDist); // open wide on the whole scene
    const heroCenter = new THREE.Vector3().copy(center);
    let heroR = sceneR;
    let heroId: string | null = null;
    let heroChangedAt = 0;
    let shot = { target: center.clone(), pos: camera.position.clone() };
    const camVel = new THREE.Vector3(), tgtVel = new THREE.Vector3();
    controls.addEventListener("start", () => { if (live.current.director) setDirector(false); }); // learner takes the camera
    let lastT = performance.now();
    /** Critically damped approach: eases in and out, never one steady speed (Unity-style SmoothDamp). */
    const smoothDamp = (cur: THREE.Vector3, goal: THREE.Vector3, vel: THREE.Vector3, time: number, dt: number) => {
      const omega = 2 / Math.max(0.0001, time);
      const x = omega * dt;
      const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
      const change = cur.clone().sub(goal);
      const temp = vel.clone().addScaledVector(change, omega).multiplyScalar(dt);
      vel.sub(temp.clone().multiplyScalar(omega)).multiplyScalar(exp);
      cur.copy(goal).add(change.add(temp).multiplyScalar(exp));
    };

    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const tmpScale = new THREE.Vector3();
    const tmpBox = new THREE.Box3();
    const tmpCenter = new THREE.Vector3();
    const reduce = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const loop = () => {
      const L = live.current;
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastT) / 1000);
      lastT = now;
      const smooth = L.playing && !reduce && !!L.getPosition;
      const pos = smooth ? L.getPosition!() : L.frameIndex;
      const st = model3dStateAt(frames, pos);
      const world = resolveWorldMatrices(parts, st.transforms);
      const silent = inSilentBeat(stepFrames, pos);
      for (const p of parts) {
        const m = meshes.get(p.id);
        const w = world.get(p.id);
        if (!m || !w) continue;
        w.decompose(tmpPos, tmpQuat, tmpScale);
        let ex = L.exploded;
        if (smooth) {
          // Shaped move: anticipation, eased travel, staggered landing (outer parts settle late).
          const r = explodeFor(frames, moves, pos, delays.get(p.id) ?? 0);
          ex = r.value;
          const prev = lastP.get(p.id);
          if (r.moveIndex >= 0 && prev && prev.move === r.moveIndex && prev.p < LAND_AT && r.p >= LAND_AT
            && soundParts.has(p.id) && !silent) {
            playContact(soundKindFor(p), (mags.get(p.id) ?? 0) / maxMag); // on the frame of contact
          }
          lastP.set(p.id, { move: r.moveIndex, p: r.p });
        }
        const e = m.userData.explode as number[];
        m.position.set(tmpPos.x + e[0] * ex, tmpPos.y + e[1] * ex, tmpPos.z + e[2] * ex);
        m.quaternion.copy(tmpQuat);
      }
      // Hero: the light moves first; the camera follows CAMERA_LAG_S later.
      const h = heroAt(frames, pos);
      const hm = h ? meshes.get(h) : undefined;
      if (h !== heroId) {
        heroId = h;
        heroChangedAt = now;
        if (hm) {
          const hb = tmpBox.setFromObject(hm);
          hb.getCenter(heroCenter);
          heroR = Math.max(0.15, hb.getBoundingSphere(new THREE.Sphere()).radius);
        }
        const c = closeness(stepFrames, pos);
        // Frame everything this step talks about (the light stays on the single hero part).
        const fi = Math.max(0, Math.min(frames.length - 1, Math.round(pos)));
        const groupBox = new THREE.Box3();
        for (const id of [h, ...(frames[fi]?.caption_parts ?? [])]) {
          const gm = id ? meshes.get(id) : undefined;
          if (gm) groupBox.expandByObject(gm);
        }
        const groupCenter = groupBox.isEmpty() ? heroCenter.clone() : groupBox.getCenter(new THREE.Vector3());
        const groupR = groupBox.isEmpty() ? heroR : Math.max(heroR, groupBox.getBoundingSphere(new THREE.Sphere()).radius);
        const focusPoint = hm ? center.clone().lerp(groupCenter, 0.35 + 0.65 * c) : center.clone();
        const closeDist = hm ? Math.max(groupR * 2.8, sceneR * 1.1) : homeDist;
        const dist = wideDist + (closeDist - wideDist) * c; // wide at the first step → closest at the last
        shot = { target: focusPoint, pos: focusPoint.clone().addScaledVector(startDir, dist) };
      }
      const k = reduce ? 1 : 1 - Math.exp(-dt / 0.12); // light leads: fast, eased
      const dimGoal = hm ? DIM : 1;
      dimNow += (dimGoal - dimNow) * k;
      hemi.intensity = base.hemi * dimNow;
      key.intensity = base.key * dimNow;
      fill.intensity = base.fill * dimNow;
      rim.intensity = base.rim * Math.max(dimNow, 0.5);
      spot.intensity += ((hm ? 3.2 : 0) - spot.intensity) * k;
      if (hm) {
        spot.target.position.lerp(heroCenter, k);
        const goal = heroCenter.clone().add(new THREE.Vector3(heroR * 1.5 + 1, heroR * 3 + 2.5, heroR * 2 + 1.5));
        spot.position.lerp(goal, k);
        spot.angle = Math.min(0.6, Math.max(0.12, Math.atan((heroR * 1.8) / Math.max(0.5, spot.position.distanceTo(heroCenter)))));
      }
      if (L.director && smooth && (now - heroChangedAt) / 1000 > CAMERA_LAG_S) {
        smoothDamp(camera.position, shot.pos, camVel, 0.9, dt);
        smoothDamp(controls.target, shot.target, tgtVel, 0.9, dt);
      }
      controls.update();
      renderer.render(scene, camera);
      // Floating labels with leader lines, projected by hand (CSS2D-style).
      const rect = renderer.domElement.getBoundingClientRect();
      const cw = rect.width || width, ch = rect.height || height;
      for (const [id, el] of labelRefs.current) {
        const m = meshes.get(id);
        const line = lineRefs.current.get(id);
        if (!m) continue;
        const v = tmpBox.setFromObject(m).getCenter(tmpCenter).project(camera);
        const px = (v.x * 0.5 + 0.5) * cw, py = (-v.y * 0.5 + 0.5) * ch;
        const visible = v.z < 1 && px >= 0 && px <= cw && py >= 0 && py <= ch;
        const right = px > cw / 2;
        const lx = Math.min(cw - 160, Math.max(4, px + (right ? 50 : -210)));
        const ly = Math.min(ch - 30, Math.max(4, py - 60));
        el.style.transform = `translate(${lx}px, ${ly}px)`;
        el.style.opacity = visible ? "1" : "0";
        if (line) {
          line.setAttribute("x1", px.toFixed(1));
          line.setAttribute("y1", py.toFixed(1));
          line.setAttribute("x2", (right ? lx : lx + el.offsetWidth).toFixed(1));
          line.setAttribute("y2", (ly + 13).toFixed(1));
          line.style.opacity = visible ? "1" : "0";
        }
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    const ro = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
        const w = host.clientWidth || width;
        const h = Math.round((w * 9) / 16);
        renderer.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      })
      : null;
    ro?.observe(host);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      controls.dispose();
      for (const m of meshes.values()) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
      for (const d of disposables) d.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      builtRef.current = null;
      onCanvas?.(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viz.id]);

  // Apply cut / highlight (positions are driven by the render loop).
  useEffect(() => {
    const b = builtRef.current;
    if (!b) return;
    b.plane.constant = cut;
    for (const m of b.meshes.values()) {
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.clippingPlanes = cutOn ? [b.plane] : [];
      const id = m.userData.partId as string;
      const lit = id === selected || id === focus;
      const baseE = (mat.userData.baseEmissive as THREE.Color | undefined) ?? new THREE.Color(0);
      mat.emissive = lit ? new THREE.Color(0xffb020) : baseE.clone();
      mat.emissiveIntensity = lit ? 0.45 : ((mat.userData.baseEmissiveIntensity as number | undefined) ?? 0);
      mat.needsUpdate = true;
    }
  }, [cut, cutOn, focus, selected]);

  const pick = (ev: { clientX: number; clientY: number }): THREE.Mesh | null => {
    const b = builtRef.current;
    if (!b) return null;
    const rect = b.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndc = new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, b.camera);
    const hits = ray.intersectObjects([...b.meshes.values()], false);
    return (hits[0]?.object as THREE.Mesh) ?? null;
  };

  const selectPart = (id: string | null) => {
    setSelected(id);
    const p = parts.find((x) => x.id === id);
    if (p && readAloud) void speak(`${p.name}. ${p.description}`, settings).catch(() => {});
  };

  const exportGlb = () => {
    const b = builtRef.current;
    if (!b) return;
    setGlbBusy(true);
    setErr(null);
    const group = new THREE.Group();
    for (const m of b.meshes.values()) group.add(m.clone());
    new GLTFExporter().parse(
      group,
      (result) => {
        const blob = new Blob([result as ArrayBuffer], { type: "model/gltf-binary" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = safeFileName(viz.template, "glb");
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setGlbBusy(false);
      },
      (e) => {
        setErr("Export failed: " + String((e as unknown as Error)?.message ?? e));
        setGlbBusy(false);
      },
      { binary: true },
    );
  };

  const sel = parts.find((p) => p.id === selected) ?? parts.find((p) => p.id === focus) ?? null;
  const labelled = captionParts.map((id) => parts.find((p) => p.id === id)).filter((p): p is Model3dPart => !!p);

  if (failed) {
    return (
      <div className="viz-3d-fallback" role="status">
        <p className="warning">{failed}</p>
        <ul>{parts.map((p) => <li key={p.id}><strong>{p.name}</strong> — {p.description}</li>)}</ul>
      </div>
    );
  }

  return (
    <div className="viz-3d">
      <div className="viz-3d-stage">
        <div
          ref={hostRef}
          className="viz-3d-host"
          data-testid="viz-3d-host"
          onPointerMove={(ev) => {
            const m = pick(ev);
            const rect = (ev.currentTarget as HTMLDivElement).getBoundingClientRect();
            setHover(m ? { name: m.name, x: ev.clientX - rect.left, y: ev.clientY - rect.top } : null);
          }}
          onPointerLeave={() => setHover(null)}
          onClick={(ev) => {
            const m = pick(ev);
            if (m) selectPart(m.userData.partId as string);
          }}
        />
        <svg className="viz-3d-leaders" aria-hidden="true">
          {labelled.map((p) => (
            <line key={p.id} ref={(el) => { if (el) lineRefs.current.set(p.id, el); else lineRefs.current.delete(p.id); }} />
          ))}
        </svg>
        {labelled.map((p) => (
          <div key={p.id} className="viz-3d-label" data-testid={`viz-label-${p.id}`}
            ref={(el) => { if (el) labelRefs.current.set(p.id, el); else labelRefs.current.delete(p.id); }}>
            {p.name}
          </div>
        ))}
        {hover ? <div className="viz-3d-hover" style={{ left: hover.x + 12, top: hover.y + 12 }}>{hover.name}</div> : null}
      </div>
      <aside className="viz-3d-side" aria-label="Model parts">
        <label>
          Exploded {exploded.toFixed(2)}
          <input type="range" min={0} max={1} step={0.01} value={exploded} onChange={(e) => setExploded(Number(e.target.value))} data-testid="viz-exploded" />
        </label>
        <label><input type="checkbox" checked={cutOn} onChange={(e) => setCutOn(e.target.checked)} data-testid="viz-cut-toggle" /> Cross-section ({axis} axis)</label>
        <label title="While playing, the camera starts wide and moves in on each step's part. Drag the view to take over.">
          <input type="checkbox" checked={director} onChange={(e) => setDirector(e.target.checked)} data-testid="viz-director" /> Director camera
        </label>
        <label title="Short sounds when parts land, matched to their material (metal, glass, soft).">
          <input type="checkbox" checked={sfx} onChange={(e) => { setSfx(e.target.checked); setSfxEnabled(e.target.checked); }} data-testid="viz-sfx" /> Sound effects
        </label>
        <label>
          Cut position
          <input type="range" min={range[0]} max={range[1]} step={(range[1] - range[0]) / 100 || 0.01} value={cut} disabled={!cutOn} onChange={(e) => setCut(Number(e.target.value))} />
        </label>
        <ul className="viz-parts">
          {parts.map((p) => (
            <li key={p.id}>
              <button type="button" className="link-btn" aria-pressed={selected === p.id} onClick={() => selectPart(p.id)}>
                <span className="viz-part-swatch" style={{ background: p.color }} aria-hidden="true" /> {p.name}
              </button>
            </li>
          ))}
        </ul>
        {sel ? (
          <div className="viz-part-info" aria-live="polite">
            <h4>{sel.name}</h4>
            <p>{sel.description}</p>
          </div>
        ) : <p className="muted">Click a part to learn about it. Drag to rotate, scroll to zoom, right-drag to pan.</p>}
        <p className="muted small-print">Quality {viz.quality}{prof.shadows ? ` · soft shadows ${prof.shadows}` : " · no shadows"}{prof.pmrem ? " · studio reflections" : ""}</p>
        <button type="button" data-testid="viz-export-glb" onClick={exportGlb} disabled={glbBusy}>{glbBusy ? "Exporting…" : "Export 3D (.glb)"}</button>
        {err ? <p className="error-text">{err}</p> : null}
      </aside>
    </div>
  );
}
