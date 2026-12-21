import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { shade } from "../lib/character";
import { Avatar } from "./Avatar";
import { mouthScale } from "../lib/lipsync";
import type { TutorAvatarProps, TutorPhase } from "./TutorAvatar";

/** Three-tone ramp for an anime cel-shaded look. */
function toonRamp(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 175, 175, 175, 255, 255, 255, 255, 255]), 3, 1);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** Syllable-like mouth rhythm (~5 Hz with variation) when no live audio level is available. */
export function talkFlap(nowMs: number): number {
  const t = nowMs / 1000;
  return Math.max(0, Math.min(1, 0.35 + 0.35 * Math.sin(t * 31) * Math.sin(t * 7.3) + 0.15 * Math.sin(t * 13)));
}

/** Colours of the hologram ring for each phase (Jarvis-style status at a glance). */
export const PHASE_GLOW: Record<TutorPhase, string> = {
  idle: "#5aa9ff", listening: "#3ee6b0", thinking: "#ffb84d", speaking: "#7fd8ff",
};

function buildCharacter(character: TutorAvatarProps["character"], angular: boolean) {
  const model = new THREE.Group();
  const head = new THREE.Group();
  const geometries = {
    round: new THREE.SphereGeometry(1, 32, 22),
    facet: new THREE.SphereGeometry(1, 18, 14),
    cone: new THREE.ConeGeometry(1, 2, 4),
    ring: new THREE.TorusGeometry(1, 0.11, 12, 32),
  };
  const materials = new Map<string, THREE.Material>();
  const ramp = toonRamp();
  const outlineMat = new THREE.MeshBasicMaterial({ color: "#1b1426", side: THREE.BackSide });

  function shape(parent: THREE.Object3D, color: string, pos: number[], size: number[],
    rotation = 0, geometry: keyof typeof geometries = "round", outline = true) {
    let material = materials.get(color);
    if (!material) {
      material = new THREE.MeshToonMaterial({ color, gradientMap: ramp });
      materials.set(color, material);
    }
    const mesh = new THREE.Mesh(geometries[geometry], material);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.scale.set(size[0], size[1], size[2]);
    mesh.rotation.z = rotation;
    parent.add(mesh);
    // Ink outline (inverted hull) on the larger shapes only, like anime line art.
    if (outline && Math.min(size[0], size[1]) > 0.14 && geometry !== "ring") {
      const line = new THREE.Mesh(geometries[geometry], outlineMat);
      line.scale.setScalar(1 + 0.035 / Math.max(0.2, Math.min(size[0], size[1])));
      mesh.add(line);
    }
    return mesh;
  }

  const { hair_color: hair, skin_tone: skin, outfit_color: outfit, eye_color: iris } = character;
  const ink = "#251c35";
  const accent = shade(outfit, 0.48);
  const hairLight = shade(hair, 0.20);
  const hairShade = shade(hair, -0.22);
  const faceWidth = angular ? 0.64 : 0.73;
  const eyeY = angular ? 0.12 : 0.15;
  const eyeHeight = angular ? 0.13 : 0.21;

  head.position.y = 0.28;
  model.add(head);
  shape(model, outfit, [0, -0.91, 0], [0.94, 0.46, 0.49]);
  shape(model, skin, [0, -0.58, 0.015], [0.24, 0.32, 0.24]);
  for (const side of [-1, 1]) {
    shape(model, accent, [side * 0.19, -0.75, 0.36], [0.12, 0.27, 0.11], side * -0.43, "facet");
    shape(model, shade(outfit, -0.17), [side * 0.68, -0.90, 0.08], [0.28, 0.34, 0.40], side * 0.32);
  }

  const longHair = ["long", "bob", "twin_tails", "ponytail"].includes(character.hair_style);
  shape(head, hairShade, [0, longHair ? 0.12 : 0.29, -0.24], [faceWidth + 0.13, longHair ? 0.98 : 0.68, 0.56]);
  shape(head, skin, [0, 0.01, 0.025], [faceWidth, angular ? 0.80 : 0.75, 0.59], 0, angular ? "facet" : "round");
  const eyes: THREE.Group[] = [];
  const irises: THREE.Mesh[] = [];
  const brows: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    shape(head, skin, [side * faceWidth, -0.04, 0.03], [0.135, 0.20, 0.14], side * -0.19);
    shape(head, shade(skin, -0.17), [side * (faceWidth + 0.03), -0.04, 0.14], [0.068, 0.109, 0.029], side * -0.19, "round", false);
    const eye = new THREE.Group();
    eye.position.set(side * faceWidth * 0.47, eyeY, 0.534);
    eye.rotation.y = side * 0.22;
    head.add(eye);
    eyes.push(eye);
    shape(eye, ink, [0, 0, 0], [0.217, eyeHeight, 0.065], side * 0.14, "round", false);
    shape(eye, "#fff8f0", [0, -0.012, 0.033], [0.190, eyeHeight * 0.82, 0.050], side * 0.14, "round", false);
    // Pupil and highlight are children of the iris (in iris-local units) so the gaze moves them together.
    const ix = -side * 0.013, iy = -0.008, iz = 0.075, sx = 0.092, sy = eyeHeight * 0.74, sz = 0.035;
    const irisMesh = shape(eye, iris, [ix, iy, iz], [sx, sy, sz], 0, "round", false);
    shape(irisMesh, shade(iris, -0.65), [0, (0.007 - iy) / sy, (0.101 - iz) / sz],
      [0.045 / sx, (eyeHeight * 0.51) / sy, 0.019 / sz], 0, "round", false);
    shape(irisMesh, "#ffffff", [(-0.037 - ix) / sx, (eyeHeight * 0.31 - iy) / sy, (0.120 - iz) / sz],
      [0.033 / sx, 0.033 / sy, 0.010 / sz], 0, "round", false);
    shape(eye, "#fff3ef", [0.038, -eyeHeight * 0.23, 0.11], [0.014, 0.013, 0.008], 0, "round", false);
    irises.push(irisMesh);
    brows.push(shape(head, hairShade, [side * 0.31, eyeY + eyeHeight + 0.073, 0.49], [0.17, 0.026, 0.033], side * 0.16));
    shape(head, shade(skin, -0.11), [side * 0.42, -0.18, 0.48], [0.108, 0.043, 0.04], -side * 0.12);
  }
  shape(head, skin, [0, -0.105, 0.598], [0.09, 0.105, 0.086], 0, angular ? "facet" : "round");
  shape(head, shade(skin, -0.18), [0, -0.344, 0.562], [0.122, 0.041, 0.018], 0, "round", false);
  const mouth = shape(head, "#743447", [0, -0.33, 0.574], [0.116, 0.029, 0.020], 0, "round", false);

  shape(head, hair, [0, 0.61, -0.015], [faceWidth + 0.09, 0.40, 0.65]);
  shape(head, hairLight, [-0.26, 0.65, 0.44], [0.24, 0.19, 0.14], -0.58);
  if (angular) {
    shape(head, hair, [-0.33, 0.52, 0.45], [0.27, 0.48, 0.18], -0.72, "facet");
    shape(head, hairShade, [0.36, 0.59, 0.44], [0.31, 0.25, 0.18], 0.73, "facet");
  } else {
    for (const strand of [-1, 0, 1]) {
      shape(head, strand === 0 ? hairLight : hair, [strand * 0.26, 0.55, 0.48],
        [0.23, 0.31 - Math.abs(strand) * 0.04, 0.18], 0.34 + strand * 0.22);
    }
  }
  for (const side of [-1, 1]) {
    switch (character.hair_style) {
      case "long":
      case "bob":
        shape(head, hair, [side * 0.57, character.hair_style === "long" ? -0.38 : -0.06, 0.10],
          [0.22, character.hair_style === "long" ? 0.69 : 0.51, 0.32], side * 0.08);
        break;
      case "twin_tails":
        shape(head, hair, [side * 0.75, -0.04, -0.22], [0.29, 0.74, 0.34], side * 0.29);
        shape(head, accent, [side * 0.69, 0.44, -0.14], [0.16, 0.14, 0.16]);
        break;
      case "spiky":
        shape(head, hair, [side * 0.43, 0.87, -0.07], [0.29, 0.40, 0.29], side * -0.64, "cone");
        break;
    }

    switch (character.accessory) {
      case "glasses":
        shape(head, ink, [side * 0.31, eyeY, 0.675], [0.235, 0.19, 0.14], 0, "ring");
        break;
      case "headphones":
        shape(head, accent, [side * (faceWidth + 0.10), 0.01, 0.08], [0.12, 0.24, 0.22]);
        break;
      case "cat_ears":
        shape(head, hairShade, [side * 0.48, 0.94, 0], [0.26, 0.31, 0.23], side * -0.26, "cone");
        shape(head, "#dd8fb0", [side * 0.49, 0.95, 0.10], [0.14, 0.21, 0.10], side * -0.26, "cone");
        break;
      case "ribbon":
        shape(head, "#e8697d", [-0.47 + side * 0.15, 0.66, 0.59], [0.19, 0.082, 0.060], side * 0.34);
        break;
    }
  }
  if (character.hair_style === "ponytail") shape(head, hair, [0.52, -0.29, -0.54], [0.30, 0.79, 0.35], 0.46);
  if (character.accessory === "glasses") shape(head, ink, [0, eyeY, 0.68], [0.10, 0.022, 0.025]);
  if (character.accessory === "star_clip") {
    const star = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const angle = Math.PI / 2 + i * Math.PI / 5;
      const radius = i % 2 === 0 ? 0.14 : 0.06;
      if (i === 0) star.moveTo(0, radius);
      else star.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
    star.closePath();
    // The clip shares the outfit's light fabric material.
    const geometry = new THREE.ShapeGeometry(star);
    const material = materials.get(accent);
    const clip = new THREE.Mesh(geometry, material);
    clip.position.set(-0.49, 0.55, 0.63);
    head.add(clip);
    clip.rotation.z = 0.25;
    return { model, head, eyes, irises, brows, mouth, dispose: () => { geometry.dispose(); dispose(); } };
  }

  function dispose() {
    Object.values(geometries).forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
    outlineMat.dispose();
    ramp.dispose();
  }
  return { model, head, eyes, irises, brows, mouth, dispose };
}

export function buildHologram() {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: PHASE_GLOW.idle, transparent: true, opacity: 0.55,
    blending: THREE.AdditiveBlending, depthWrite: false });
  const ringGeo = new THREE.TorusGeometry(1.35, 0.018, 8, 96);
  const outer = new THREE.Mesh(ringGeo, mat);
  outer.rotation.x = Math.PI / 2;
  outer.position.y = -1.32;
  const inner = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.012, 8, 72, Math.PI * 1.5), mat);
  inner.rotation.x = Math.PI / 2;
  inner.position.y = -1.32;
  const halo = new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.008, 6, 96, Math.PI * 1.2), mat);
  halo.position.set(0, 0.25, -0.9);
  const dotGeo = new THREE.SphereGeometry(0.035, 8, 6);
  const dots = Array.from({ length: 6 }, () => {
    const d = new THREE.Mesh(dotGeo, mat);
    group.add(d);
    return d;
  });
  group.add(outer, inner, halo);
  return {
    group, mat, outer, inner, halo, dots,
    dispose: () => { mat.dispose(); ringGeo.dispose(); inner.geometry.dispose(); halo.geometry.dispose(); dotGeo.dispose(); },
  };
}

export default function TutorModel3d({ character, style, speaking, phase: phaseProp, speechLevel, visemes }: TutorAvatarProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const talking = useRef(speaking);
  const phase = useRef<TutorPhase>(phaseProp ?? (speaking ? "speaking" : "idle"));
  useEffect(() => { phase.current = phaseProp ?? (speaking ? "speaking" : "idle"); }, [phaseProp, speaking]);
  const [failed, setFailed] = useState(false);
  const { hair_style, hair_color, skin_tone, eye_color, outfit_color, accessory } = character;

  useEffect(() => { talking.current = speaking; }, [speaking]);
  useEffect(() => {
    if (!canvas.current) return;
    if (typeof WebGL2RenderingContext === "undefined") {
      setFailed(true);
      return;
    }
    const el = canvas.current;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: el, alpha: true, antialias: true, powerPreference: "low-power" });
    } catch {
      setFailed(true);
      return;
    }
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 15);
    camera.position.set(0, -0.1, 6.0);
    camera.lookAt(0, 0.06, 0);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    scene.add(new THREE.HemisphereLight("#fff4ea", "#a4a5db", 2.15));
    const key = new THREE.DirectionalLight("#fff0d6", 2.1);
    key.position.set(3, 4, 5);
    scene.add(key);
    const rim = new THREE.DirectionalLight("#b8d7ff", 1.35);
    rim.position.set(-3, 2, -4);
    scene.add(rim);
    const avatar = buildCharacter({ name: "", personality: "calm_friend", hair_style, hair_color, skin_tone, eye_color, outfit_color, accessory }, style === "manhwa");
    scene.add(avatar.model);
    const holo = buildHologram();
    scene.add(holo.group);
    const glow = new THREE.Color();
    let gaze = { x: 0, y: 0, until: 0 };
    let mouthOpen = 0;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const resize = new ResizeObserver(() => {
      const width = Math.max(1, el.clientWidth);
      const height = Math.max(1, el.clientHeight);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    });
    resize.observe(el);
    const lost = (event: Event) => { event.preventDefault(); setFailed(true); };
    el.addEventListener("webglcontextlost", lost);
    let drawAt = 0;
    renderer.setAnimationLoop((ms) => {
      if (ms - drawAt < 32 || document.hidden) return;
      drawAt = ms;
      const time = ms / 1000;
      const reduced = motion.matches;
      const ph = phase.current;
      // Head: gentle sway; tilt while listening, look up-and-aside while thinking.
      const tilt = ph === "listening" ? 0.10 : 0;
      const lookUp = ph === "thinking" ? -0.12 : 0;
      avatar.head.rotation.y = reduced ? 0 : Math.sin(time * 1.05) * 0.11 + (ph === "thinking" ? 0.18 : 0);
      avatar.head.rotation.x = reduced ? lookUp : Math.sin(time * 1.28) * 0.035 + lookUp;
      avatar.head.rotation.z = reduced ? tilt : tilt + Math.sin(time * 0.7) * 0.02;
      avatar.model.scale.y = reduced ? 1 : 1 + Math.sin(time * 2.1) * 0.006; // breathing
      // Eyes: blink, and small saccades so the gaze feels alive.
      const blink = reduced ? 1 : Math.max(0.10, Math.min(1, Math.abs(time % 4.6 - 4.3) * 12));
      avatar.eyes.forEach((eye) => { eye.scale.y = blink; });
      if (!reduced && time > gaze.until) {
        gaze = ph === "thinking" ? { x: 0.035, y: 0.03, until: time + 1.2 }
          : { x: (Math.random() - 0.5) * 0.04, y: (Math.random() - 0.5) * 0.02, until: time + 1.5 + Math.random() * 2.5 };
      }
      avatar.irises.forEach((iris) => {
        iris.position.x += ((iris.userData.baseX ??= iris.position.x) + gaze.x - iris.position.x) * 0.3;
        iris.position.y += ((iris.userData.baseY ??= iris.position.y) + gaze.y - iris.position.y) * 0.3;
      });
      // Brows: raised while listening, one raised while thinking.
      avatar.brows.forEach((brow, i) => {
        const baseY = (brow.userData.baseY ??= brow.position.y);
        const lift = ph === "listening" ? 0.035 : ph === "thinking" ? (i === 1 ? 0.05 : -0.005) : 0;
        brow.position.y += (baseY + lift - brow.position.y) * 0.25;
      });
      // Mouth: follows the real voice loudness (smoothed); a soft smile otherwise.
      // Live level from the voice analyser (null = no audio stream, e.g. browser voices) → natural rhythm instead.
      const live = speechLevel?.current;
      const target = talking.current || ph === "speaking" ? (live ?? talkFlap(ms)) : 0;
      mouthOpen += (target - mouthOpen) * 0.45;
      const vis = talking.current || ph === "speaking" ? visemes?.current : null;
      if (vis) { // real vowel shapes from the voice: open for "aa", wide for "ee", round for "oo"
        const m = mouthScale(vis);
        avatar.mouth.scale.y += (m.h - avatar.mouth.scale.y) * 0.5;
        avatar.mouth.scale.x += (m.w - avatar.mouth.scale.x) * 0.5;
        mouthOpen = Math.max(mouthOpen, vis.open);
      } else {
        avatar.mouth.scale.y = 0.029 + mouthOpen * 0.10;
        avatar.mouth.scale.x = 0.116 - mouthOpen * 0.025;
      }
      // Hologram: colour = state; spins faster while thinking; pulses with the voice.
      glow.set(PHASE_GLOW[ph]);
      holo.mat.color.lerp(glow, 0.15);
      const pulse = ph === "speaking" ? mouthOpen : ph === "listening" ? 0.5 + 0.5 * Math.sin(time * 4) : 0.2;
      holo.mat.opacity = 0.35 + 0.45 * pulse;
      const spin = reduced ? 0 : ph === "thinking" ? 2.4 : ph === "idle" ? 0.25 : 0.8;
      holo.outer.rotation.z = time * spin * 0.3;
      holo.inner.rotation.z = -time * spin;
      holo.halo.rotation.z = Math.PI * 0.4 + Math.sin(time * 0.5) * 0.3;
      holo.outer.scale.setScalar(1 + (ph === "speaking" ? mouthOpen * 0.06 : 0));
      holo.dots.forEach((d, i) => {
        const a = time * (0.6 + spin * 0.4) + (i * Math.PI) / 3;
        d.visible = ph !== "idle";
        d.position.set(Math.cos(a) * 1.35, -1.32 + Math.sin(time * 2 + i) * 0.05, Math.sin(a) * 1.35);
      });
      renderer.render(scene, camera);
    });
    return () => {
      resize.disconnect();
      el.removeEventListener("webglcontextlost", lost);
      renderer.setAnimationLoop(null);
      renderer.dispose();
      avatar.dispose();
      holo.dispose();
    };
  }, [hair_style, hair_color, skin_tone, eye_color, outfit_color, accessory, style, failed, speechLevel, visemes]);

  return failed
    ? <Avatar character={character} mood="happy" speaking={speaking} size={170} />
    : <canvas ref={canvas} className="tutor-model3d" role="img" aria-label={`${character.name}, 3D ${style} tutor`} />;
}

