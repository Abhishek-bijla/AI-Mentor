import { lazy, Suspense, useEffect, useState, type RefObject } from "react";
import type { TutorCharacter } from "../api/contract";
import { api } from "../api/client";
import { Avatar } from "./Avatar";
import { PortraitTutor } from "./PortraitTutor";
import { usePortrait } from "../lib/portrait";
import type { Visemes } from "../lib/lipsync";

export type TutorArtStyle = "anime" | "manhwa";

const STYLE_KEY = "mentoros:tutor-art-style";
export function readTutorArtStyle(): TutorArtStyle {
  return localStorage.getItem(STYLE_KEY) === "manhwa" ? "manhwa" : "anime";
}
export function saveTutorArtStyle(style: TutorArtStyle) {
  localStorage.setItem(STYLE_KEY, style);
}

/** What the tutor is doing; drives expression, gaze and the hologram colour. */
export type TutorPhase = "idle" | "listening" | "thinking" | "speaking";

export interface TutorAvatarProps {
  character: TutorCharacter;
  style: TutorArtStyle;
  speaking?: boolean;
  phase?: TutorPhase;
  /** Live voice loudness 0..1 from the call's audio analyser (null when unavailable). */
  speechLevel?: RefObject<number | null>;
  /** Live mouth shapes (aa/ih/ou/ee/oh) from the voice spectrum; null when not speaking real audio. */
  visemes?: RefObject<Visemes | null>;
}

const Model = lazy(() => import("./TutorModel3d"));
const Vrm = lazy(() => import("./VrmTutor"));

// Whether the learner installed their own VRM model (asked once; refreshed after upload/remove).
export const AVATAR_MODEL_EVENT = "mentoros:avatar-model";
let customModel: Promise<boolean> | null = null;
function hasCustomModel(): Promise<boolean> {
  customModel ??= api.avatarModel().then((s) => s.available, () => false);
  return customModel;
}
export function avatarModelChanged(): void {
  customModel = null;
  window.dispatchEvent(new Event(AVATAR_MODEL_EVENT));
}

export function TutorAvatar({ character, style, speaking = false, phase, speechLevel, visemes }: TutorAvatarProps) {
  const portrait = usePortrait();
  const [custom, setCustom] = useState(false);
  const [vrmFailed, setVrmFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = () => {
      setVrmFailed(false);
      void hasCustomModel().then((v) => { if (alive) setCustom(v); });
    };
    check();
    window.addEventListener(AVATAR_MODEL_EVENT, check);
    return () => { alive = false; window.removeEventListener(AVATAR_MODEL_EVENT, check); };
  }, []);
  const ph = phase ?? (speaking ? "speaking" : "idle");
  if (portrait?.enabled) return <PortraitTutor portrait={portrait} speaking={ph === "speaking"} speechLevel={speechLevel} visemes={visemes} />;
  const fallback = <Avatar character={character} mood="happy" speaking={speaking} size={170} />;
  return (
    <Suspense fallback={fallback}>
      {custom && !vrmFailed
        ? <Vrm key="vrm" phase={ph} speaking={speaking} speechLevel={speechLevel} visemes={visemes} label={`${character.name}, your 3D tutor model`} onError={() => setVrmFailed(true)} />
        : <Model character={character} style={style} speaking={speaking} phase={phase} speechLevel={speechLevel} visemes={visemes} />}
    </Suspense>
  );
}
