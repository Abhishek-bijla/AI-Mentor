/** The learner's ORIGINAL tutor character: defaults, presets, palettes and validation. */
import { VOICE_PRESETS, type CharacterPersonality, type Settings, type TutorCharacter, type VoicePreset } from "../api/contract";

export type HairStyle = TutorCharacter["hair_style"];
export type Accessory = TutorCharacter["accessory"];

export const HAIR_STYLES: HairStyle[] = ["long", "short", "twin_tails", "ponytail", "spiky", "bob"];
export const HAIR_STYLE_LABELS: Record<HairStyle, string> = {
  long: "Long", short: "Short", twin_tails: "Twin tails", ponytail: "Ponytail", spiky: "Spiky", bob: "Bob",
};
export const ACCESSORIES: Accessory[] = ["none", "glasses", "ribbon", "headphones", "cat_ears", "star_clip"];
export const ACCESSORY_LABELS: Record<Accessory, string> = {
  none: "None", glasses: "Glasses", ribbon: "Ribbon", headphones: "Headphones", cat_ears: "Cat ears", star_clip: "Star clip",
};

export const PERSONALITIES: CharacterPersonality[] = ["calm_friend", "cheerful", "wise_mentor", "playful_rival", "cool_senpai", "shy_genius"];
export const PERSONALITY_INFO: Record<CharacterPersonality, { label: string; description: string }> = {
  calm_friend: { label: "Calm friend", description: "Gentle and patient; explains slowly and never rushes you." },
  cheerful: { label: "Cheerful", description: "Bright and bubbly; celebrates every small win with you." },
  wise_mentor: { label: "Wise mentor", description: "Thoughtful and steady; uses stories and big-picture ideas." },
  playful_rival: { label: "Playful rival", description: "Teasing but kind; challenges you to beat your best." },
  cool_senpai: { label: "Cool senpai", description: "Relaxed and confident; short, clear tips from someone a step ahead." },
  shy_genius: { label: "Shy genius", description: "Quiet and brilliant; precise answers with a nervous smile." },
};

export const SKIN_TONES = ["#fde7d6", "#f8d9c4", "#f1c7a6", "#e0ac83", "#c68a5e", "#a86b43", "#8a5230", "#5e3a22"];
export const HAIR_COLORS = ["#1f2a5a", "#1b1b1f", "#6b4226", "#c48a3f", "#f2d36b", "#c9ccd6", "#f27fb2", "#8a5cd6", "#3fa58a", "#d2453b"];
export const EYE_COLORS = ["#4a7bd1", "#3f8f6b", "#6b4226", "#7a5cd6", "#e0559a", "#d28a1f", "#2b2b3a", "#c23b3b"];
export const OUTFIT_COLORS = ["#6c8ebf", "#ffcf5c", "#2f3542", "#8e6cc0", "#e8697d", "#4fa36b", "#f4f4f4", "#d9822b"];

/** Original tutors for Character Studio. */
export const CHARACTER_PRESETS: TutorCharacter[] = [
  { name: "Aiko", personality: "calm_friend", hair_style: "long", hair_color: "#1f2a5a", eye_color: "#4a7bd1", skin_tone: "#f8d9c4", outfit_color: "#6c8ebf", accessory: "none" },
  { name: "Haru", personality: "cheerful", hair_style: "twin_tails", hair_color: "#f27fb2", eye_color: "#e0559a", skin_tone: "#fde7d6", outfit_color: "#ffcf5c", accessory: "ribbon" },
  { name: "Ren", personality: "cool_senpai", hair_style: "spiky", hair_color: "#c9ccd6", eye_color: "#7a5cd6", skin_tone: "#f1c7a6", outfit_color: "#2f3542", accessory: "headphones" },
  { name: "Mika", personality: "shy_genius", hair_style: "bob", hair_color: "#6b4226", eye_color: "#3f8f6b", skin_tone: "#e0ac83", outfit_color: "#8e6cc0", accessory: "glasses" },
  { name: "Seo-jin", personality: "wise_mentor", hair_style: "short", hair_color: "#1b1b1f", eye_color: "#6b4226", skin_tone: "#f1c7a6", outfit_color: "#2f3542", accessory: "none" },
  // Original energetic "hero" tutors (own designs, not based on any existing character).
  { name: "Kaito", personality: "playful_rival", hair_style: "spiky", hair_color: "#3fa58a", eye_color: "#d28a1f", skin_tone: "#e0ac83", outfit_color: "#4fa36b", accessory: "headphones" },
  { name: "Sora", personality: "cheerful", hair_style: "ponytail", hair_color: "#8a5cd6", eye_color: "#e0559a", skin_tone: "#f8d9c4", outfit_color: "#e8697d", accessory: "star_clip" },
];
export const DEFAULT_CHARACTER: TutorCharacter = CHARACTER_PRESETS[0];

const HEX = /^#[0-9a-fA-F]{6}$/;
const color = (v: unknown, d: string) => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : d);

/** Validate a (possibly missing or partial) character from the backend; fill gaps with the default. */
export function normalizeCharacter(c: Partial<TutorCharacter> | null | undefined): TutorCharacter {
  const d = DEFAULT_CHARACTER;
  const x = c ?? {};
  const name = typeof x.name === "string" && x.name.trim() ? x.name.trim().slice(0, 30) : d.name;
  return {
    name,
    personality: PERSONALITIES.includes(x.personality as CharacterPersonality) ? (x.personality as CharacterPersonality) : d.personality,
    hair_style: HAIR_STYLES.includes(x.hair_style as HairStyle) ? (x.hair_style as HairStyle) : d.hair_style,
    hair_color: color(x.hair_color, d.hair_color),
    eye_color: color(x.eye_color, d.eye_color),
    skin_tone: color(x.skin_tone, d.skin_tone),
    outfit_color: color(x.outfit_color, d.outfit_color),
    accessory: ACCESSORIES.includes(x.accessory as Accessory) ? (x.accessory as Accessory) : d.accessory,
  };
}

/** Random look (keeps the name and personality). `rnd` is injectable for tests. */
export function randomizeCharacter(c: TutorCharacter, rnd: () => number = Math.random): TutorCharacter {
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length) % xs.length];
  return {
    ...c,
    hair_style: pick(HAIR_STYLES),
    hair_color: pick(HAIR_COLORS),
    eye_color: pick(EYE_COLORS),
    skin_tone: pick(SKIN_TONES),
    outfit_color: pick(OUTFIT_COLORS),
    accessory: pick(ACCESSORIES),
  };
}

export type VoiceFields = Pick<Settings, "voice_preset" | "voice_rate" | "voice_pitch">;
/** Matching voice for a personality. Shy genius = calm friend speed with pitch 1.2 (stored as "custom"). */
export function matchingVoice(p: CharacterPersonality): VoiceFields & { label: string } {
  const from = (preset: Exclude<VoicePreset, "custom">) => ({
    voice_preset: preset as VoicePreset, voice_rate: VOICE_PRESETS[preset].rate, voice_pitch: VOICE_PRESETS[preset].pitch, label: VOICE_PRESETS[preset].label,
  });
  switch (p) {
    case "calm_friend": return from("calm_friend");
    case "cheerful": return from("cheerful_anime");
    case "wise_mentor": return from("wise_mentor");
    case "playful_rival": return from("energetic_coach");
    case "cool_senpai": return from("storyteller");
    case "shy_genius": return { voice_preset: "custom", voice_rate: VOICE_PRESETS.calm_friend.rate, voice_pitch: 1.2, label: "Calm friend, pitch 1.2" };
  }
}

/** Mix a "#rrggbb" color toward black (amount < 0) or white (amount > 0). */
export function shade(hex: string, amount: number): string {
  const h = HEX.test(hex) ? hex : "#888888";
  const n = parseInt(h.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const t = amount < 0 ? v * (1 + amount) : v + (255 - v) * amount;
    return Math.max(0, Math.min(255, Math.round(t)));
  });
  return "#" + ch.map((v) => v.toString(16).padStart(2, "0")).join("");
}
