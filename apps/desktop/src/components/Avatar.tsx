/**
 * Hand-drawn SVG bust of the learner's ORIGINAL tutor character (generic chibi anime style).
 * No external assets; all shapes are inline. Animations are CSS-only and disabled under
 * prefers-reduced-motion (the expression still changes).
 */
import { useState } from "react";
import type { CharacterMood, TutorCharacter } from "../api/contract";
import { PERSONALITY_INFO, shade } from "../lib/character";

export interface AvatarProps {
  character: TutorCharacter;
  mood: CharacterMood;
  speaking?: boolean;
  size?: number;
}

type EyeKind = "open" | "happy" | "surprised" | "look_up";
type MouthKind = "smile" | "neutral" | "flat" | "talk" | "big_smile" | "soft_smile" | "o";

export function expressionFor(mood: CharacterMood, speaking: boolean): { eyes: EyeKind; mouth: MouthKind } {
  switch (mood) {
    case "listening": return { eyes: "open", mouth: "neutral" };
    case "thinking": return { eyes: "look_up", mouth: "flat" };
    case "talking": return { eyes: "open", mouth: speaking ? "talk" : "smile" };
    case "happy": return { eyes: "happy", mouth: "big_smile" };
    case "encouraging": return { eyes: "open", mouth: "soft_smile" };
    case "surprised": return { eyes: "surprised", mouth: "o" };
    default: return { eyes: "open", mouth: speaking ? "talk" : "smile" };
  }
}

const LINE = "#2b1d22";
const MOUTH = "#7a2d36";

// ---------- hair ----------
function BackHair({ style, c, dark }: { style: TutorCharacter["hair_style"]; c: string; dark: string }) {
  const common = { fill: dark, stroke: shade(c, -0.45), strokeWidth: 1.5, strokeLinejoin: "round" as const };
  switch (style) {
    case "long":
      return <path className="hair-back" {...common} d="M50,84 Q44,30 100,26 Q156,30 150,84 L158,192 Q134,204 122,176 L78,176 Q66,204 42,192 Z" />;
    case "short":
      return <path className="hair-back" {...common} d="M52,92 Q46,30 100,28 Q154,30 148,92 Q150,112 140,120 L60,120 Q50,112 52,92 Z" />;
    case "twin_tails":
      return (
        <g className="hair-back">
          <path {...common} d="M54,70 Q18,84 22,140 Q26,182 46,198 Q40,150 56,112 Z" />
          <path {...common} d="M146,70 Q182,84 178,140 Q174,182 154,198 Q160,150 144,112 Z" />
          <path {...common} d="M52,92 Q46,30 100,28 Q154,30 148,92 L146,118 L54,118 Z" />
          <circle cx="54" cy="72" r="6" fill={shade(c, 0.35)} stroke={shade(c, -0.45)} strokeWidth="1.5" />
          <circle cx="146" cy="72" r="6" fill={shade(c, 0.35)} stroke={shade(c, -0.45)} strokeWidth="1.5" />
        </g>
      );
    case "ponytail":
      return (
        <g className="hair-back">
          <path {...common} d="M128,46 Q178,52 172,116 Q168,160 148,184 Q160,124 134,84 Z" />
          <path {...common} d="M52,92 Q46,30 100,28 Q154,30 148,92 L146,120 L54,120 Z" />
          <ellipse cx="134" cy="50" rx="7" ry="5" fill={shade(c, 0.35)} stroke={shade(c, -0.45)} strokeWidth="1.5" />
        </g>
      );
    case "spiky":
      return <path className="hair-back" {...common} d="M50,100 L38,82 L52,74 L40,52 L60,52 L56,28 L78,40 L86,16 L100,34 L114,16 L122,40 L144,28 L140,52 L160,52 L148,74 L162,82 L150,100 L146,124 L54,124 Z" />;
    case "bob":
      return <path className="hair-back" {...common} d="M50,86 Q44,30 100,28 Q156,30 150,86 L154,142 Q132,152 120,138 L80,138 Q68,152 46,142 Z" />;
  }
}

function FrontHair({ style, c }: { style: TutorCharacter["hair_style"]; c: string }) {
  const p = { fill: c, stroke: shade(c, -0.45), strokeWidth: 1.5, strokeLinejoin: "round" as const };
  const highlight = <path d="M70,50 Q100,38 130,50" fill="none" stroke="#ffffff" strokeOpacity="0.35" strokeWidth="4" strokeLinecap="round" />;
  const sideLocks = (len: number) => (
    <>
      <path {...p} d={`M56,78 Q48,${100 + len / 2} 58,${120 + len} Q62,${104 + len / 2} 66,86 Z`} />
      <path {...p} d={`M144,78 Q152,${100 + len / 2} 142,${120 + len} Q138,${104 + len / 2} 134,86 Z`} />
    </>
  );
  switch (style) {
    case "spiky":
      return (
        <g className="hair-front">
          <path {...p} d="M54,90 Q50,36 100,32 Q150,36 146,90 L138,72 L132,88 L122,66 L114,86 L104,64 L96,86 L86,66 L80,88 L70,68 L62,90 Z" />
          <path {...p} d="M56,80 L48,118 L64,92 Z" />
          <path {...p} d="M144,80 L152,118 L136,92 Z" />
          {highlight}
        </g>
      );
    case "bob":
      return (
        <g className="hair-front">
          <path {...p} d="M54,92 Q50,36 100,32 Q150,36 146,92 L144,86 Q100,74 56,86 Z" />
          <path {...p} d="M54,84 Q46,116 54,138 L66,136 Q60,112 64,88 Z" />
          <path {...p} d="M146,84 Q154,116 146,138 L134,136 Q140,112 136,88 Z" />
          {highlight}
        </g>
      );
    case "short":
      return (
        <g className="hair-front">
          <path {...p} d="M54,90 Q50,36 100,32 Q150,36 146,90 Q140,72 130,84 Q124,66 112,80 Q104,62 96,80 Q86,64 76,82 Q66,70 60,90 Z" />
          {sideLocks(-8)}
          {highlight}
        </g>
      );
    default: // long, twin_tails, ponytail share soft bangs with long side locks
      return (
        <g className="hair-front">
          <path {...p} d="M54,90 Q50,36 100,32 Q150,36 146,90 Q140,70 130,82 Q124,64 112,80 Q104,60 96,80 Q86,62 76,82 Q66,68 60,90 Z" />
          {sideLocks(style === "long" ? 18 : 8)}
          {highlight}
        </g>
      );
  }
}

// ---------- face ----------
function Eye({ cx, kind, color }: { cx: number; kind: EyeKind; color: string }) {
  const cy = 102;
  if (kind === "happy") {
    return <path d={`M${cx - 10},${cy + 2} Q${cx},${cy - 10} ${cx + 10},${cy + 2}`} fill="none" stroke={LINE} strokeWidth="3" strokeLinecap="round" />;
  }
  const big = kind === "surprised";
  const dx = kind === "look_up" ? -3 : 0;
  const dy = kind === "look_up" ? -4 : 0;
  const irisR = big ? [6, 8] : [8, 11];
  return (
    <g>
      <ellipse cx={cx} cy={cy} rx={big ? 12 : 11} ry={big ? 15 : 14} fill="#ffffff" stroke={LINE} strokeWidth="1" />
      <ellipse cx={cx + dx} cy={cy + 1 + dy} rx={irisR[0]} ry={irisR[1]} fill={color} />
      <ellipse cx={cx + dx} cy={cy + 3 + dy} rx={irisR[0] * 0.5} ry={irisR[1] * 0.55} fill={shade(color, -0.55)} />
      <circle cx={cx - 3 + dx} cy={cy - 5 + dy} r="3.2" fill="#ffffff" />
      <circle cx={cx + 3 + dx} cy={cy + 4 + dy} r="1.5" fill="#ffffff" opacity="0.9" />
      <path d={`M${cx - 12},${cy - 10} Q${cx},${cy - 19} ${cx + 12},${cy - 11}`} fill="none" stroke={LINE} strokeWidth="3" strokeLinecap="round" />
    </g>
  );
}

function Mouth({ kind }: { kind: MouthKind }) {
  const stroke = { fill: "none", stroke: MOUTH, strokeWidth: 2.2, strokeLinecap: "round" as const };
  switch (kind) {
    case "neutral": return <path {...stroke} d="M95,130 Q100,132 105,130" />;
    case "flat": return <path {...stroke} d="M95,131 L104,129" />;
    case "talk": return <ellipse className="av-mouth-talk" cx="100" cy="130" rx="5" ry="4.5" fill={MOUTH} />;
    case "big_smile":
      return (
        <g>
          <path d="M89,126 Q100,143 111,126 Z" fill={MOUTH} stroke={MOUTH} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M94,134 Q100,139 106,134 Q100,131 94,134 Z" fill="#e8798a" />
        </g>
      );
    case "soft_smile": return <path {...stroke} d="M91,127 Q100,136 109,127" />;
    case "o": return <ellipse cx="100" cy="131" rx="4" ry="5" fill={MOUTH} />;
    default: return <path {...stroke} d="M93,128 Q100,134 107,128" />;
  }
}

// ---------- accessories ----------
function AccessoryBack({ a, c }: { a: TutorCharacter["accessory"]; c: string }) {
  if (a === "cat_ears") {
    return (
      <g className="acc-cat-ears">
        <path d="M58,58 L56,16 L90,40 Z" fill={c} stroke={shade(c, -0.45)} strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M63,50 L62,26 L82,40 Z" fill="#f4a7b9" />
        <path d="M142,58 L144,16 L110,40 Z" fill={c} stroke={shade(c, -0.45)} strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M137,50 L138,26 L118,40 Z" fill="#f4a7b9" />
      </g>
    );
  }
  return null;
}

function AccessoryFront({ a, outfit }: { a: TutorCharacter["accessory"]; outfit: string }) {
  switch (a) {
    case "glasses":
      return (
        <g className="acc-glasses" fill="#ffffff" fillOpacity="0.12" stroke="#333a44" strokeWidth="2">
          <circle cx="80" cy="103" r="14" />
          <circle cx="120" cy="103" r="14" />
          <path d="M94,102 Q100,98 106,102" fill="none" />
        </g>
      );
    case "ribbon":
      return (
        <g className="acc-ribbon" fill="#e8466b" stroke="#a52346" strokeWidth="1.2" strokeLinejoin="round">
          <path d="M140,44 L124,32 L126,56 Z" />
          <path d="M140,44 L156,32 L154,56 Z" />
          <circle cx="140" cy="44" r="5" />
        </g>
      );
    case "headphones":
      return (
        <g className="acc-headphones">
          <path d="M48,96 Q44,20 100,18 Q156,20 152,96" fill="none" stroke="#3a3f4a" strokeWidth="7" strokeLinecap="round" />
          <rect x="38" y="84" width="18" height="32" rx="7" fill="#3a3f4a" />
          <rect x="144" y="84" width="18" height="32" rx="7" fill="#3a3f4a" />
          <rect x="42" y="90" width="10" height="20" rx="4" fill={outfit} />
          <rect x="148" y="90" width="10" height="20" rx="4" fill={outfit} />
        </g>
      );
    case "star_clip":
      return (
        <path className="acc-star-clip" d="M64,56 L66.9,62 L73.5,62.6 L68.5,67 L70,73.5 L64,70 L58,73.5 L59.5,67 L54.5,62.6 L61.1,62 Z"
          fill="#ffd34d" stroke="#c99a14" strokeWidth="1.2" strokeLinejoin="round" />
      );
    default:
      return null;
  }
}

// ---------- mood extras ----------
function Extras({ mood }: { mood: CharacterMood }) {
  if (mood === "thinking") {
    return (
      <g className="av-thought" aria-hidden="true">
        <circle cx="46" cy="62" r="3" fill="#ffffff" stroke="#9aa3ad" />
        <circle cx="38" cy="50" r="5" fill="#ffffff" stroke="#9aa3ad" />
        <ellipse cx="28" cy="28" rx="24" ry="15" fill="#ffffff" stroke="#9aa3ad" />
        <text x="28" y="33" textAnchor="middle" fontSize="18" fill="#5b6470">…</text>
      </g>
    );
  }
  if (mood === "happy") {
    const star = (x: number, y: number, r: number) => `M${x},${y - r} L${x + r * 0.3},${y - r * 0.3} L${x + r},${y} L${x + r * 0.3},${y + r * 0.3} L${x},${y + r} L${x - r * 0.3},${y + r * 0.3} L${x - r},${y} L${x - r * 0.3},${y - r * 0.3} Z`;
    return (
      <g className="av-sparkles" fill="#ffc93c" aria-hidden="true">
        <path className="av-sparkle" d={star(166, 46, 9)} />
        <path className="av-sparkle s2" d={star(34, 64, 7)} />
        <path className="av-sparkle s3" d={star(172, 112, 6)} />
      </g>
    );
  }
  if (mood === "encouraging") {
    return (
      <g className="av-thumbs" aria-hidden="true">
        <circle cx="168" cy="182" r="20" fill="#fff4c2" stroke="#e2a100" strokeWidth="1.5" />
        <rect x="159" y="180" width="18" height="14" rx="4" fill="#f8d9c4" stroke="#b07a55" strokeWidth="1.2" />
        <rect x="160" y="166" width="7" height="18" rx="3.5" fill="#f8d9c4" stroke="#b07a55" strokeWidth="1.2" />
      </g>
    );
  }
  if (mood === "surprised") {
    return <text className="av-exclaim" x="164" y="50" fontSize="28" fontWeight="700" fill="#e2a100" aria-hidden="true">!</text>;
  }
  return null;
}

export function avatarLabel(character: TutorCharacter, mood: CharacterMood): string {
  const p = PERSONALITY_INFO[character.personality]?.label.toLowerCase() ?? character.personality;
  return `${character.name}, ${p}, ${mood}`;
}

export function Avatar({ character, mood, speaking = false, size = 160 }: AvatarProps) {
  const ch = character;
  const [blinkSec] = useState(() => 3 + Math.random() * 2); // blink every 3–5 s
  const { eyes, mouth } = expressionFor(mood, speaking);
  const hairDark = shade(ch.hair_color, -0.28);
  const skinDark = shade(ch.skin_tone, -0.25);
  const tilt = mood === "listening" ? "rotate(-6 100 150)" : undefined;
  return (
    <svg
      className={`avatar mood-${mood}${speaking ? " speaking" : ""}`}
      data-testid="avatar"
      role="img"
      aria-label={avatarLabel(ch, mood)}
      viewBox="0 0 200 220"
      width={size}
      height={(size * 220) / 200}
      style={{ ["--blink" as string]: `${blinkSec.toFixed(2)}s` }}
    >
      <g className="av-bust">
        <g className="av-body">
          <rect x="90" y="138" width="20" height="30" fill={skinDark} />
          <path d="M34,220 Q38,172 100,164 Q162,172 166,220 Z" fill={ch.outfit_color} stroke={shade(ch.outfit_color, -0.4)} strokeWidth="1.5" />
          <path d="M82,166 L100,190 L118,166 L110,164 L100,176 L90,164 Z" fill="#ffffff" stroke={shade(ch.outfit_color, -0.4)} strokeWidth="1.2" strokeLinejoin="round" />
        </g>
        <g className="av-head" transform={tilt}>
          <BackHair style={ch.hair_style} c={ch.hair_color} dark={hairDark} />
          <ellipse cx="54" cy="104" rx="6" ry="9" fill={ch.skin_tone} stroke={skinDark} />
          <ellipse cx="146" cy="104" rx="6" ry="9" fill={ch.skin_tone} stroke={skinDark} />
          <path d="M54,86 Q54,140 100,150 Q146,140 146,86 Q146,40 100,40 Q54,40 54,86 Z" fill={ch.skin_tone} stroke={skinDark} strokeWidth="1.5" />
          <ellipse cx="72" cy="121" rx="8" ry="4" fill="#ff8fa3" opacity={mood === "happy" || mood === "encouraging" ? 0.7 : 0.4} />
          <ellipse cx="128" cy="121" rx="8" ry="4" fill="#ff8fa3" opacity={mood === "happy" || mood === "encouraging" ? 0.7 : 0.4} />
          <g className={`av-eyes eyes-${eyes}`}>
            <Eye cx={80} kind={eyes} color={ch.eye_color} />
            <Eye cx={120} kind={eyes} color={ch.eye_color} />
          </g>
          <g className="av-brows" fill="none" stroke={shade(ch.hair_color, -0.4)} strokeWidth="2.5" strokeLinecap="round">
            <path d={eyes === "surprised" ? "M70,76 Q80,70 90,76" : "M70,82 Q80,78 90,82"} />
            <path d={eyes === "surprised" ? "M110,76 Q120,70 130,76" : "M110,82 Q120,78 130,82"} />
          </g>
          <path d="M100,113 l-2,5 l3,0.5" fill="none" stroke={skinDark} strokeWidth="1.5" strokeLinecap="round" />
          <g className={`av-mouth mouth-${mouth}`}>
            <Mouth kind={mouth} />
          </g>
          <AccessoryBack a={ch.accessory} c={ch.hair_color} />
          <FrontHair style={ch.hair_style} c={ch.hair_color} />
          <AccessoryFront a={ch.accessory} outfit={ch.outfit_color} />
        </g>
      </g>
      <Extras mood={mood} />
    </svg>
  );
}
