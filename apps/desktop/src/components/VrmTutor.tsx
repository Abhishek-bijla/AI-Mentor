/** The learner's own VRM model (e.g. made in VRoid Studio) as the 3D tutor: lip-sync, blinking, gaze, idle motion,
 * expressions by state and the same hologram status ring as the built-in tutor. Loaded from the local backend only. */
import { useEffect, useRef, type RefObject } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils, type VRM } from "@pixiv/three-vrm";
import { vrmBuffer } from "../lib/vrmCache";
import { buildHologram, PHASE_GLOW, talkFlap } from "./TutorModel3d";
import type { TutorPhase } from "./TutorAvatar";
import type { Visemes } from "../lib/lipsync";

/** Expression weights per state (VRM 1.0 preset names; three-vrm maps VRM 0.x presets onto these). */
export const PHASE_EXPRESSION: Record<TutorPhase, Partial<Record<"happy" | "relaxed" | "surprised", number>>> = {
  idle: { happy: 0.15 },
  listening: { relaxed: 0.35 },
  thinking: { surprised: 0.12 },
  speaking: { happy: 0.3 },
};

export default function VrmTutor({ phase, speaking, speechLevel, visemes, label, onError }: {
  phase: TutorPhase;
  speaking: boolean;
  speechLevel?: RefObject<number | null>;
  visemes?: RefObject<Visemes | null>;
  label: string;
  onError: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const phaseRef = useRef(phase);
  const talking = useRef(speaking);
  const fail = useRef(onError);
  const level = useRef(speechLevel);
  const shapes = useRef(visemes);
  useEffect(() => { level.current = speechLevel; shapes.current = visemes; }, [speechLevel, visemes]);
  useEffect(() => { phaseRef.current = phase; talking.current = speaking; }, [phase, speaking]);
  useEffect(() => { fail.current = onError; }, [onError]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    if (typeof WebGL2RenderingContext === "undefined") { fail.current(); return; }
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: el, alpha: true, antialias: true, powerPreference: "low-power" });
    } catch {
      fail.current();
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 20);
    scene.add(new THREE.HemisphereLight("#fff4ea", "#8f93c9", 1.6));
    const key = new THREE.DirectionalLight("#fff0d6", 2.0);
    key.position.set(1, 2, 2);
    scene.add(key);
    const rim = new THREE.DirectionalLight("#9fd0ff", 1.2);
    rim.position.set(-1.5, 1.5, -2);
    scene.add(rim);
    const holo = buildHologram();
    scene.add(holo.group);
    const lookTarget = new THREE.Object3D();
    scene.add(lookTarget);

    let vrm: VRM | null = null;
    let disposed = false;
    const resize = new ResizeObserver(() => {
      const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    resize.observe(el);

    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    vrmBuffer()
      .then((buf) => loader.parseAsync(buf.slice(0), ""))
      .then((gltf) => {
        const loaded = gltf.userData.vrm as VRM | undefined;
        if (disposed) { if (loaded) VRMUtils.deepDispose(loaded.scene); return; }
        if (!loaded) throw new Error("not a VRM");
        VRMUtils.removeUnnecessaryVertices(gltf.scene);
        VRMUtils.combineSkeletons(gltf.scene);
        VRMUtils.rotateVRM0(loaded); // VRM 0.x faces -Z; turn it to face the camera like VRM 1.0
        loaded.scene.traverse((o) => { o.frustumCulled = false; });
        const h = loaded.humanoid;
        // Natural standing pose instead of the T-pose.
        h.getNormalizedBoneNode("leftUpperArm")?.rotation.set(0, 0, -1.2);
        h.getNormalizedBoneNode("rightUpperArm")?.rotation.set(0, 0, 1.2);
        h.getNormalizedBoneNode("leftLowerArm")?.rotation.set(0, 0, -0.15);
        h.getNormalizedBoneNode("rightLowerArm")?.rotation.set(0, 0, 0.15);
        scene.add(loaded.scene);
        loaded.update(0);
        // Frame head and shoulders.
        const headPos = new THREE.Vector3();
        (h.getNormalizedBoneNode("head") ?? loaded.scene).getWorldPosition(headPos);
        const y = headPos.y;
        camera.position.set(0, y + 0.02, 1.55);
        camera.lookAt(0, y - 0.12, 0);
        lookTarget.position.set(0, y, 1.55);
        if (loaded.lookAt) loaded.lookAt.target = lookTarget;
        holo.group.scale.setScalar(0.32);
        holo.group.position.set(0, y + 0.12, -0.05); // ring at shoulder height, halo behind the head
        vrm = loaded;
      })
      .catch(() => { if (!disposed) fail.current(); });

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const clock = new THREE.Clock();
    const glow = new THREE.Color();
    let mouth = 0, gazeUntil = 0, nextBlink = 2, blinkT = -1;
    renderer.setAnimationLoop((ms) => {
      if (document.hidden) return;
      const dt = Math.min(0.1, clock.getDelta());
      const t = ms / 1000;
      const ph = phaseRef.current;
      const reduced = motion.matches;
      if (vrm) {
        const em = vrm.expressionManager;
        const live = level.current?.current;
        const target = talking.current || ph === "speaking" ? (live ?? talkFlap(ms)) : 0;
        mouth += (target - mouth) * 0.45;
        if (em) {
          const vis = talking.current || ph === "speaking" ? shapes.current?.current : null;
          if (vis) { // full viseme set from the voice spectrum
            em.setValue("aa", vis.aa);
            em.setValue("ih", vis.ih);
            em.setValue("ou", vis.ou);
            em.setValue("ee", vis.ee);
            em.setValue("oh", vis.oh);
          } else {
            em.setValue("aa", mouth * 0.9);
            em.setValue("oh", mouth * 0.25);
            em.setValue("ih", 0);
            em.setValue("ou", 0);
            em.setValue("ee", 0);
          }
          for (const name of ["happy", "relaxed", "surprised"] as const) {
            const want = PHASE_EXPRESSION[ph][name] ?? 0;
            em.setValue(name, (em.getValue(name) ?? 0) + (want - (em.getValue(name) ?? 0)) * 0.1);
          }
          // Blink every 2-6 s (quick close/open).
          if (!reduced && blinkT < 0 && t > nextBlink) blinkT = 0;
          if (blinkT >= 0) {
            blinkT += dt;
            em.setValue("blink", Math.sin(Math.min(1, blinkT / 0.16) * Math.PI));
            if (blinkT > 0.16) { blinkT = -1; nextBlink = t + 2 + Math.random() * 4; em.setValue("blink", 0); }
          }
        }
        // Gaze: mostly at the learner, small glances; up-and-aside while thinking.
        if (!reduced && t > gazeUntil) {
          const base = camera.position;
          if (ph === "thinking") lookTarget.position.set(base.x + 0.5, base.y + 0.35, base.z);
          else lookTarget.position.set(base.x + (Math.random() - 0.5) * 0.25, base.y + (Math.random() - 0.5) * 0.12, base.z);
          gazeUntil = t + (ph === "thinking" ? 1.2 : 1.5 + Math.random() * 2.5);
        }
        const h = vrm.humanoid;
        if (!reduced) {
          const tilt = ph === "listening" ? 0.12 : 0;
          h.getNormalizedBoneNode("neck")?.rotation.set(Math.sin(t * 1.2) * 0.03, Math.sin(t * 0.9) * 0.06, tilt * 0.6);
          h.getNormalizedBoneNode("spine")?.rotation.set(0, Math.sin(t * 0.5) * 0.03, Math.sin(t * 0.7) * 0.015);
          h.getNormalizedBoneNode("chest")?.rotation.set(Math.sin(t * 2.1) * 0.015, 0, 0); // breathing
        }
        vrm.update(dt);
      }
      glow.set(PHASE_GLOW[ph]);
      holo.mat.color.lerp(glow, 0.15);
      const spin = reduced ? 0 : ph === "thinking" ? 2.4 : ph === "idle" ? 0.25 : 0.8;
      holo.mat.opacity = 0.3 + 0.4 * (ph === "speaking" ? mouth : ph === "listening" ? 0.5 + 0.5 * Math.sin(t * 4) : 0.2);
      holo.outer.rotation.z = t * spin * 0.3;
      holo.inner.rotation.z = -t * spin;
      holo.dots.forEach((d, i) => {
        const a = t * (0.6 + spin * 0.4) + (i * Math.PI) / 3;
        d.visible = ph !== "idle";
        d.position.set(Math.cos(a) * 1.35, -1.32, Math.sin(a) * 1.35);
      });
      renderer.render(scene, camera);
    });

    return () => {
      disposed = true;
      resize.disconnect();
      renderer.setAnimationLoop(null);
      if (vrm) VRMUtils.deepDispose(vrm.scene);
      holo.dispose();
      renderer.dispose();
    };
  }, []);

  return <canvas ref={canvas} className="tutor-model3d" role="img" aria-label={label} data-testid="vrm-tutor" />;
}
