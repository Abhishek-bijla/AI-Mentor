/**
 * Pure 3D motion math for model3d frames (three.js math classes only; no renderer).
 * Imported only by the lazily loaded Model3dView, so three stays out of the main bundle.
 *
 * Semantics (contract 1.5): a frame transform {position, rotation} is applied ON TOP of a part's base pose
 * (position offset is added, rotation angles are added to the base Euler angles). A part with attached_to
 * moves rigidly with its parent: it inherits the parent's motion relative to the parent's base pose.
 * The explode offset is added afterwards (see Model3dView).
 */
import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import type { Model3dFrame, Model3dPart } from "../api/contract";

export type Vec3 = [number, number, number];
export interface PartTransform { position?: Vec3; rotation?: Vec3 }
export type Transforms = Record<string, PartTransform>;

const v3 = (a: unknown): Vec3 => (Array.isArray(a) && a.length === 3 && a.every((x) => typeof x === "number" && Number.isFinite(x)) ? (a as Vec3) : [0, 0, 0]);

function poseMatrix(pos: Vec3, rot: Vec3): Matrix4 {
  const q = new Quaternion().setFromEuler(new Euler(rot[0], rot[1], rot[2], "XYZ"));
  return new Matrix4().compose(new Vector3(pos[0], pos[1], pos[2]), q, new Vector3(1, 1, 1));
}

/** World matrix for each part (before the explode offset). Cycles in attached_to are ignored safely. */
export function resolveWorldMatrices(parts: Model3dPart[], transforms: Transforms | undefined): Map<string, Matrix4> {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const deltaCache = new Map<string, Matrix4>();
  const visiting = new Set<string>();
  // delta(p) = delta(parent) * (ownPose * basePose^-1)
  const delta = (id: string): Matrix4 => {
    const cached = deltaCache.get(id);
    if (cached) return cached;
    const p = byId.get(id);
    if (!p || visiting.has(id)) return new Matrix4();
    visiting.add(id);
    const base = v3(p.position);
    const baseRot = v3(p.rotation);
    const t = transforms?.[id];
    let local = new Matrix4();
    if (t) {
      const tp = v3(t.position);
      const tr = v3(t.rotation);
      const own = poseMatrix([base[0] + tp[0], base[1] + tp[1], base[2] + tp[2]], [baseRot[0] + tr[0], baseRot[1] + tr[1], baseRot[2] + tr[2]]);
      local = own.multiply(poseMatrix(base, baseRot).invert());
    }
    const parentId = p.attached_to && byId.has(p.attached_to) ? p.attached_to : null;
    const d = parentId ? delta(parentId).clone().multiply(local) : local;
    visiting.delete(id);
    deltaCache.set(id, d);
    return d;
  };
  const out = new Map<string, Matrix4>();
  for (const p of parts) out.set(p.id, delta(p.id).clone().multiply(poseMatrix(v3(p.position), v3(p.rotation))));
  return out;
}

/** Decompose a world matrix into position + Euler rotation (XYZ). */
export function decompose(m: Matrix4): { position: Vec3; rotation: Vec3 } {
  const p = new Vector3();
  const q = new Quaternion();
  const s = new Vector3();
  m.decompose(p, q, s);
  const e = new Euler().setFromQuaternion(q, "XYZ");
  return { position: [p.x, p.y, p.z], rotation: [e.x, e.y, e.z] };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Shortest-path angle interpolation, so a rotor going 350° → 10° spins forward, not back. */
export function lerpAngle(a: number, b: number, t: number): number {
  const TAU = Math.PI * 2;
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return a + d * t;
}

/** Interpolate two frames' transforms at fraction t (0..1). Missing entries count as the identity transform. */
export function interpolateTransforms(a: Transforms | undefined, b: Transforms | undefined, t: number): Transforms {
  const ids = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  const out: Transforms = {};
  for (const id of ids) {
    const pa = v3(a?.[id]?.position), pb = v3(b?.[id]?.position);
    const ra = v3(a?.[id]?.rotation), rb = v3(b?.[id]?.rotation);
    out[id] = {
      position: [lerp(pa[0], pb[0], t), lerp(pa[1], pb[1], t), lerp(pa[2], pb[2], t)],
      rotation: [lerpAngle(ra[0], rb[0], t), lerpAngle(ra[1], rb[1], t), lerpAngle(ra[2], rb[2], t)],
    };
  }
  return out;
}

/** Frame state at a fractional playback position. */
export function model3dStateAt(frames: Model3dFrame[], pos: number): { transforms: Transforms; exploded: number; captionParts: string[]; nearest: number } {
  if (!frames.length) return { transforms: {}, exploded: 0, captionParts: [], nearest: 0 };
  const clamped = Math.max(0, Math.min(frames.length - 1, Number.isFinite(pos) ? pos : 0));
  const i = Math.floor(clamped);
  const j = Math.min(frames.length - 1, i + 1);
  const t = clamped - i;
  const fa = frames[i], fb = frames[j];
  const nearest = t < 0.5 ? i : j;
  return {
    transforms: interpolateTransforms(fa.transforms as Transforms | undefined, fb.transforms as Transforms | undefined, t),
    exploded: lerp(Number(fa.exploded) || 0, Number(fb.exploded) || 0, t),
    captionParts: (frames[nearest].caption_parts ?? []).slice(0, 8),
    nearest,
  };
}
