import { useEffect, useRef, useState } from "react";
import type { CharacterPersonality, TutorCharacter } from "../api/contract";
import { api, errorText } from "../api/client";
import { avatarModelChanged, readTutorArtStyle, saveTutorArtStyle, TutorAvatar, type TutorArtStyle, type TutorPhase } from "../components/TutorAvatar";
import { resetVrmCache } from "../lib/vrmCache";
import type { AvatarModelStatus } from "../api/contract";
import { fmtBytes } from "../lib/format";
import { useCompanion } from "../components/Companion";
import { ErrorBox } from "../components/Common";
import { voiceCatalog } from "../lib/voice";
import { PhotoTutorSettings } from "./PhotoTutorSettings";
import { TUTOR_COLLECTIONS, TUTOR_LIBRARY } from "../lib/tutorLibrary";
import {
  ACCESSORIES, ACCESSORY_LABELS, CHARACTER_PRESETS, EYE_COLORS, HAIR_COLORS, HAIR_STYLE_LABELS, HAIR_STYLES,
  matchingVoice, normalizeCharacter, OUTFIT_COLORS, PERSONALITIES, PERSONALITY_INFO, randomizeCharacter, SKIN_TONES,
} from "../lib/character";

const MATCHING_PIPER_VOICE: Record<CharacterPersonality, string> = {
  calm_friend: "en_US-lessac-medium",
  cheerful: "en_US-amy-medium",
  wise_mentor: "en_US-ryan-high",
  playful_rival: "en_US-amy-medium",
  cool_senpai: "en_US-ryan-high",
  shy_genius: "en_GB-alba-medium",
};

const MATCHING_KOKORO_VOICE: Record<CharacterPersonality, string> = {
  calm_friend: "kokoro-heart",
  cheerful: "kokoro-emma",
  wise_mentor: "kokoro-george",
  playful_rival: "kokoro-bella",
  cool_senpai: "kokoro-adam",
  shy_genius: "kokoro-nova",
};

type ColorKey = "hair_color" | "eye_color" | "skin_tone" | "outfit_color";
const COLOR_ROWS: { key: ColorKey; label: string; swatches: string[] }[] = [
  { key: "hair_color", label: "Hair", swatches: HAIR_COLORS },
  { key: "eye_color", label: "Eyes", swatches: EYE_COLORS },
  { key: "skin_tone", label: "Skin", swatches: SKIN_TONES },
  { key: "outfit_color", label: "Outfit", swatches: OUTFIT_COLORS },
];

/** Customize the learner's ORIGINAL tutor character. Saves with PUT /api/settings {character}. */
export function CharacterStudio({ onVoiceApplied }: { onVoiceApplied?: () => void }) {
  const companion = useCompanion();
  const [ch, setCh] = useState<TutorCharacter>(companion.character);
  const [artStyle, setArtStyle] = useState(readTutorArtStyle);
  const [previewPhase, setPreviewPhase] = useState<TutorPhase>("idle");
  const [collection, setCollection] = useState(TUTOR_COLLECTIONS[0].name);
  const [search, setSearch] = useState("");
  const edited = useRef(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .settings()
      .then((s) => {
        if (alive && !edited.current) setCh(normalizeCharacter(s?.character));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const set = (patch: Partial<TutorCharacter>) => {
    setMsg(null);
    edited.current = true; // user edits win over a late settings load
    setCh((c) => ({ ...c, ...patch }));
  };

  const save = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const character = normalizeCharacter({ ...ch, name: ch.name.trim() });
      if (!ch.name.trim()) throw new Error("Please give your tutor a name (1–30 characters).");
      const saved = await api.saveSettings({ character });
      const next = normalizeCharacter(saved?.character ?? character);
      setCh(next);
      companion.setCharacter(next);
      saveTutorArtStyle(artStyle);
      setMsg(`Saved! ${next.name} is ready to study with you.`);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const voice = matchingVoice(ch.personality);
  const applyVoice = async () => {
    setBusy(true);
    setErr(null);
    try {
      const { label, ...fields } = voice;
      const catalog = await voiceCatalog();
      const settings = await api.settings();
      const useEnglish = settings.language === "english" || settings.voice_engine === "kokoro";
      const kokoro = useEnglish && catalog?.kokoro?.available
        ? catalog.kokoro.voices.find((v) => v.id === MATCHING_KOKORO_VOICE[ch.personality])
        : undefined;
      const piper = catalog?.piper;
      const matched = kokoro ?? (piper?.available ? piper.voices.find((v) => v.id === MATCHING_PIPER_VOICE[ch.personality]) : undefined);
      await api.saveSettings(matched ? { ...fields, voice_id: matched.id, voice_engine: kokoro ? "kokoro" : "piper" } : fields);
      setMsg(matched ? `Voice set to ${matched.name} (${label}).` : `Voice style set to “${label}”.`);
      onVoiceApplied?.();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const query = search.trim().toLowerCase();
  const visibleTutors = TUTOR_LIBRARY.filter((entry) => (
    query ? `${entry.character.name} ${entry.collection}`.toLowerCase().includes(query) : entry.collection === collection
  ));

  return (
    <>
    <div className="character-studio" data-testid="character-studio">
      <div className="studio-preview">
        <TutorAvatar character={ch} style={artStyle} phase={previewPhase} speaking={previewPhase === "speaking"} />
        <label className="muted">
          Preview{" "}
          <select value={previewPhase} data-testid="tutor-phase-preview" aria-label="Preview the tutor's state"
            onChange={(e) => setPreviewPhase(e.target.value as TutorPhase)}>
            <option value="idle">Idle</option>
            <option value="listening">Listening</option>
            <option value="thinking">Thinking</option>
            <option value="speaking">Speaking</option>
          </select>
        </label>
      </div>
      <div className="studio-controls">
        <div className="studio-row" role="group" aria-label="Ready-made characters">
          <span className="studio-label">Presets</span>
          {CHARACTER_PRESETS.map((p) => (
            <button key={p.name} type="button" className="preset-btn" data-testid={`character-preset-${p.name}`} onClick={() => { set(p); setArtStyle(p.name === "Seo-jin" ? "manhwa" : "anime"); }}>
              {p.name} — {PERSONALITY_INFO[p.personality].label.toLowerCase()}
            </button>
          ))}
          <button type="button" onClick={() => set(randomizeCharacter(ch))}>🎲 Randomize</button>
        </div>
        <details className="tutor-library">
          <summary>Browse {TUTOR_LIBRARY.length} original tutors</summary>
          <div className="tutor-library-filters">
            <label>Search tutors <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
            <label>Collection
              <select value={collection} onChange={(e) => { setCollection(e.target.value); setSearch(""); }}>
                {TUTOR_COLLECTIONS.map((group) => <option key={group.name}>{group.name}</option>)}
              </select>
            </label>
          </div>
          <div className="tutor-library-grid" role="group" aria-label="Tutor results">
            {visibleTutors.map(({ character, style, collection: group }) => (
              <button
                key={`${group}:${character.name}`}
                type="button"
                aria-pressed={ch.name === character.name && artStyle === style}
                onClick={() => { set(character); setArtStyle(style); }}
              >
                <span className="tutor-library-swatch" style={{ backgroundColor: character.outfit_color }} aria-hidden="true" />
                {character.name}
              </button>
            ))}
          </div>
          {!visibleTutors.length ? <small role="status">No matching tutors.</small> : null}
        </details>
        <label className="studio-row">
          <span className="studio-label">3D style</span>
          <select value={artStyle} onChange={(e) => { setMsg(null); setArtStyle(e.target.value as TutorArtStyle); }}>
            <option value="anime">Anime</option>
            <option value="manhwa">Manhwa</option>
          </select>
        </label>
        <label className="studio-row">
          <span className="studio-label">Name</span>
          <input type="text" data-testid="character-name" maxLength={30} value={ch.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="studio-row">
          <span className="studio-label">Personality</span>
          <select value={ch.personality} onChange={(e) => set({ personality: e.target.value as CharacterPersonality })} aria-describedby="personality-desc">
            {PERSONALITIES.map((p) => <option key={p} value={p}>{PERSONALITY_INFO[p].label}</option>)}
          </select>
        </label>
        <small id="personality-desc" className="muted">{PERSONALITY_INFO[ch.personality].description}</small>
        <div className="studio-row" role="group" aria-label="Hair style">
          <span className="studio-label">Hair style</span>
          {HAIR_STYLES.map((h) => (
            <button key={h} type="button" className="choice-btn" aria-pressed={ch.hair_style === h} onClick={() => set({ hair_style: h })}>{HAIR_STYLE_LABELS[h]}</button>
          ))}
        </div>
        {COLOR_ROWS.map((row) => (
          <div key={row.key} className="studio-row" role="group" aria-label={`${row.label} color`}>
            <span className="studio-label">{row.label}</span>
            {row.swatches.map((c) => (
              <button key={c} type="button" className="swatch-btn" style={{ background: c }} aria-label={`${row.label} color ${c}`} aria-pressed={ch[row.key] === c} onClick={() => set({ [row.key]: c })} />
            ))}
            <input type="color" aria-label={`Custom ${row.label.toLowerCase()} color`} value={ch[row.key]} onChange={(e) => set({ [row.key]: e.target.value })} />
          </div>
        ))}
        <div className="studio-row" role="group" aria-label="Accessory">
          <span className="studio-label">Accessory</span>
          {ACCESSORIES.map((a) => (
            <button key={a} type="button" className="choice-btn" aria-pressed={ch.accessory === a} onClick={() => set({ accessory: a })}>{ACCESSORY_LABELS[a]}</button>
          ))}
        </div>
        <div className="actions">
          <button type="button" data-testid="character-save" onClick={() => void save()} disabled={busy}>Save character</button>
          <button type="button" data-testid="character-voice" onClick={() => void applyVoice()} disabled={busy}>Apply matching voice ({voice.label})</button>
        </div>
        {msg ? <p role="status">{msg}</p> : null}
        <ErrorBox error={err} />
        <p className="small-print">Choose the installed voice independently under Settings → Voice.</p>
      </div>
    </div>
    <PhotoTutorSettings />
    <OwnModel />
    </>
  );
}

/** Upload the learner's own VRM tutor model (made by them, e.g. in VRoid Studio). */
export function OwnModel() {
  const [st, setSt] = useState<AvatarModelStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api.avatarModel().then(setSt, () => setSt({ available: false })); }, []);
  const done = (s: AvatarModelStatus) => { setSt(s); resetVrmCache(); avatarModelChanged(); };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setErr(null);
    if (file.size > 100 * 1024 * 1024) { setErr("The model is larger than 100 MB."); return; }
    setBusy(true);
    try { done(await api.uploadAvatarModel(file)); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try { await api.deleteAvatarModel(); done({ available: false }); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <section className="own-model" aria-labelledby="h-own-model" data-testid="own-model">
      <h4 id="h-own-model">Your own 3D model (VRM)</h4>
      <p className="muted">
        Use a full 3D anime character you designed yourself, for example in the free VRoid Studio (Export → VRM).
        It gets lip-sync, blinking, eye contact and expressions. Only use a model you made or have the rights to use.
        The file stays on this laptop.
      </p>
      {st?.available ? (
        <p data-testid="own-model-status">
          Using <strong>{st.title || st.name}</strong> (VRM {st.vrm_version}, {fmtBytes(st.bytes ?? 0)}).{" "}
          <button type="button" onClick={() => void remove()} disabled={busy}>Remove (back to the built-in tutor)</button>
        </p>
      ) : null}
      <label>
        {st?.available ? "Replace model" : "Choose a .vrm file"}{" "}
        <input type="file" accept=".vrm,.glb" data-testid="own-model-input" disabled={busy}
          onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      {busy ? <span className="muted" role="status"> Loading model…</span> : null}
      <ErrorBox error={err} />
    </section>
  );
}
