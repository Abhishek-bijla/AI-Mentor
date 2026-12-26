import { useEffect, useState, type ReactNode } from "react";
import { VOICE_PRESETS, type Health, type MemoryItem, type Settings as SettingsT, type VoiceCatalog, type VoicePreset } from "../api/contract";
import { api, errorText } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { ErrorBox, Spinner } from "../components/Common";
import { fmtBytes, fmtDate } from "../lib/format";
import { CharacterStudio } from "./CharacterStudio";
import { Appearance, Features, HealthDetails } from "./Diagnostics";
import { TextField } from "../components/TextField";
import { normalizeLanguage, useCompanion } from "../components/Companion";
import { applyPreset, applySlider, HINDI_VOICE_NOTE, speak, stop as stopVoice, TEST_PHRASE, useLocalVoices, voiceCatalog, voiceSettingsOf } from "../lib/voice";
import { canRecord, sttStatus } from "../components/MicButton";
import { savePortrait } from "../lib/portrait";
import { Icon } from "../components/Icon";

const PRESET_IDS = Object.keys(VOICE_PRESETS) as Exclude<VoicePreset, "custom">[];

export function VoiceSection({ form, onChange }: { form: SettingsT; onChange: (next: SettingsT) => void }) {
  const browserVoices = useLocalVoices();
  const [catalog, setCatalog] = useState<VoiceCatalog | null | undefined>(undefined);
  const [testNote, setTestNote] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    let alive = true;
    voiceCatalog(true).then((c) => alive && setCatalog(c));
    return () => {
      alive = false;
      stopVoice();
    };
  }, []);
  const piperOk = catalog?.piper.available === true;
  const piperVoices = catalog?.piper.voices ?? [];
  const kokoroVoices = catalog?.kokoro?.voices ?? [];
  const pitchDisabled = form.voice_engine === "piper" || form.voice_engine === "kokoro";
  const hasHindiVoice =
    piperVoices.some((v) => v.id.startsWith("hi_")) || (browserVoices ?? []).some((v) => /^hi([-_]|$)/i.test(v.lang));
  const test = async () => {
    setTesting(true);
    setTestNote(null);
    try {
      const r = await speak(TEST_PHRASE, form);
      if (r.detail) setTestNote(r.detail);
      else if (!r.stopped) setTestNote(r.engine === "piper" ? "Played with Piper." : r.engine === "kokoro" ? "Played with Kokoro." : "Played with an on-device browser voice.");
    } catch (e) {
      setTestNote(errorText(e));
    } finally {
      setTesting(false);
    }
  };
  return (
    <fieldset className="voice-fieldset" aria-labelledby="h-voice">
      <legend id="h-voice">Voice</legend>
      <label>
        Engine{" "}
        <select data-testid="voice-engine" value={form.voice_engine} onChange={(e) => onChange({ ...form, voice_engine: e.target.value as SettingsT["voice_engine"] })}>
          <option value="auto">Automatic (local voices)</option>
          <option value="kokoro" disabled={!catalog?.kokoro?.available}>Kokoro (expressive English)</option>
          <option value="piper">Piper (local neural voices)</option>
          <option value="browser">Browser (on-device voices only)</option>
        </select>
      </label>
      <small className="muted">
        {catalog === undefined ? "Checking Piper…" : piperOk ? `Piper installed: ${piperVoices.length} voice(s).` : `Piper not installed${catalog?.piper.detail ? ": " + catalog.piper.detail.replace(/\.$/, "") : ""}.`}
        {" "}Browser on-device voices: {browserVoices == null ? "…" : browserVoices.length}.
      </small>
      <label>
        Voice{" "}
        <select data-testid="voice-id" value={form.voice_id} onChange={(e) => onChange({ ...form, voice_id: e.target.value })}>
          <option value="">Default</option>
          {form.voice_engine !== "piper" && form.voice_engine !== "browser" && kokoroVoices.length ? (
            <optgroup label="Kokoro">
              {kokoroVoices.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.language})</option>)}
            </optgroup>
          ) : null}
          {piperVoices.length ? (
            <optgroup label="Piper">
              {piperVoices.map((v) => <option key={"p:" + v.id} value={v.id}>{v.name} ({v.language})</option>)}
            </optgroup>
          ) : null}
          {browserVoices && browserVoices.length ? (
            <optgroup label="Browser (on-device)">
              {browserVoices.map((v) => <option key={"b:" + v.voiceURI} value={v.name}>{v.name} ({v.lang})</option>)}
            </optgroup>
          ) : null}
        </select>
      </label>
      <label>
        Style preset{" "}
        <select data-testid="voice-preset" value={form.voice_preset} onChange={(e) => onChange(applyPreset(form, e.target.value as VoicePreset))}>
          {PRESET_IDS.map((id) => <option key={id} value={id}>{VOICE_PRESETS[id].label}</option>)}
          <option value="custom">Custom</option>
        </select>
      </label>
      <label>
        Speed {form.voice_rate.toFixed(2)}×{" "}
        <input data-testid="voice-rate" type="range" min={0.5} max={2} step={0.05} value={form.voice_rate}
          onChange={(e) => onChange(applySlider(form, "voice_rate", Number(e.target.value)))} />
      </label>
      <label>
        Pitch {form.voice_pitch.toFixed(2)}{" "}
        <input data-testid="voice-pitch" type="range" min={0} max={2} step={0.05} value={form.voice_pitch} disabled={pitchDisabled}
          aria-describedby={pitchDisabled ? "pitch-note" : undefined}
          onChange={(e) => onChange(applySlider(form, "voice_pitch", Number(e.target.value)))} />
      </label>
      {pitchDisabled ? <small id="pitch-note" className="muted">Neural voices use their own pitch. The speed slider still applies.</small> : null}
      {form.voice_engine === "auto" && piperOk ? <small className="muted">Pitch applies to browser voices.</small> : null}
      <div className="actions">
        <button type="button" data-testid="voice-test" onClick={() => void test()} disabled={testing}>{testing ? "Speaking…" : "Test voice"}</button>
        {testing ? <button type="button" onClick={() => { stopVoice(); setTesting(false); }}>Stop</button> : null}
        {testNote ? <small role="status" className="muted">{testNote}</small> : null}
      </div>
      {catalog !== undefined && browserVoices != null && !hasHindiVoice ? (
        <p className="small-print" data-testid="hindi-voice-note">{HINDI_VOICE_NOTE}</p>
      ) : null}
      <p className="small-print">
        Presets change speed and pitch of any installed voice. MentorOS doesn't imitate specific real characters or people. Install more Piper voices (see docs/VOICE.md) for different voices.
      </p>
    </fieldset>
  );
}

function SettingsForm() {
  const { setLanguage } = useCompanion();
  const s = useAsync(() => api.settings(), []);
  const [form, setForm] = useState<SettingsT | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (s.data) setForm({ ...s.data, ...voiceSettingsOf(s.data), language: normalizeLanguage(s.data.language) });
  }, [s.data]);
  if (s.error) return <ErrorBox error={s.error} retry={s.reload} />;
  if (!form) return <Spinner label="Loading settings…" />;
  const set = <K extends keyof SettingsT>(k: K, v: SettingsT[K]) => {
    setSaved(false);
    setForm({ ...form, [k]: v });
  };
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const n = Math.round(form.num_ctx);
      if (!(n >= 2048 && n <= 32768)) throw new Error("Context size must be between 2048 and 32768.");
      // The character is saved by the Character studio; don't overwrite it from this form.
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { character, ...rest } = form;
      const saved = await api.saveSettings({ ...rest, num_ctx: n });
      setForm({ ...saved, ...voiceSettingsOf(saved), language: normalizeLanguage(saved?.language ?? form.language) });
      setLanguage(normalizeLanguage(saved?.language ?? form.language));
      setSaved(true);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="settings-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <fieldset className="form-group">
      <legend>You and your tutor</legend>
      <label>
        Language / भाषा{" "}
        <select data-testid="language" value={form.language} onChange={(e) => set("language", e.target.value as SettingsT["language"])}>
          <option value="auto">Auto (match how I write)</option>
          <option value="english">English</option>
          <option value="hinglish">Hinglish (Roman Hindi + English)</option>
          <option value="hindi" lang="hi">हिन्दी (Hindi)</option>
        </select>
      </label>
      <small className="muted">Code and programming terms always stay in English.</small>
      <label>Learner name <input type="text" value={form.learner_name} onChange={(e) => set("learner_name", e.target.value)} /></label>
      <label>
        Explanation style{" "}
        <select value={form.explanation_style} onChange={(e) => set("explanation_style", e.target.value as SettingsT["explanation_style"])}>
          <option value="child">Like I'm ten, step by step</option>
          <option value="simple">Simple</option>
          <option value="detailed">Detailed</option>
          <option value="socratic">Asks me questions</option>
        </select>
      </label>
      </fieldset>
      <fieldset className="form-group">
      <legend>Tutor model</legend>
      <label>
        Reasoning effort (think level){" "}
        <select value={form.think_level} onChange={(e) => set("think_level", e.target.value as SettingsT["think_level"])}>
          <option value="low">low (fastest)</option>
          <option value="medium">medium</option>
          <option value="high">high (slowest)</option>
        </select>
      </label>
      <TextField label="Context size (tokens, 2048–32768)" type="number" min={2048} max={32768} step={1024} value={form.num_ctx} onChange={(v) => set("num_ctx", Number(v))}
        check={(v) => (+v >= 2048 && +v <= 32768 ? null : "Enter a number from 2048 to 32768.")} />
      <small className="muted">Larger context uses much more RAM; 4096 is recommended on 16 GB machines.</small>
      <label><input type="checkbox" checked={form.low_memory ?? false} onChange={(e) => set("low_memory", e.target.checked)} /> Low-memory mode: smaller context, and the model leaves memory a minute after each answer (slower to start again)</label>
      </fieldset>
      <fieldset className="form-group">
      <legend>Read-aloud</legend>
      <label><input type="checkbox" checked={form.tts_enabled} onChange={(e) => set("tts_enabled", e.target.checked)} /> Enable read-aloud (on-device voices only)</label>
      </fieldset>
      <VoiceSection form={form} onChange={(next) => { setSaved(false); setForm(next); }} />
      <div className="actions">
        <button type="submit" className="primary" disabled={busy}>Save settings</button>
        {saved ? <span role="status">Saved.</span> : null}
      </div>
      <ErrorBox error={err} />
    </form>
  );
}

function MemorySection() {
  const m = useAsync(() => api.memory(), []);
  const [kind, setKind] = useState<MemoryItem["kind"]>("note");
  const [content, setContent] = useState("");
  const [skillId, setSkillId] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const add = async () => {
    setErr(null);
    try {
      await api.addMemory({ kind, content: content.trim(), skill_id: skillId.trim() || undefined });
      setContent("");
      setSkillId("");
      m.reload();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const del = async (id: number) => {
    if (!window.confirm("Delete this memory item?")) return;
    try {
      await api.deleteMemory(id);
      m.reload();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  return (
    <>
      <p className="muted">What the tutor remembers about you. Stored only on this computer.</p>
      <ErrorBox error={m.error} />
      {m.data && m.data.length === 0 ? <p className="muted">No memory items. Add something the tutor should keep in mind, such as an exam date or a topic that keeps tripping you up.</p> : null}
      <ul className="memory-list">
        {(m.data ?? []).map((it) => (
          <li key={it.id}>
            <span className="badge">{it.kind}</span>
            <span className="memory-text">{it.content}<small className="muted">{it.skill_id ? `${it.skill_id} · ` : ""}{fmtDate(it.created_at)}</small></span>
            <button type="button" className="icon-btn" aria-label={`Delete memory: ${it.content}`} onClick={() => del(it.id)}>✕</button>
          </li>
        ))}
      </ul>
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <label>
          Kind{" "}
          <select value={kind} onChange={(e) => setKind(e.target.value as MemoryItem["kind"])}>
            <option value="note">note</option>
            <option value="preference">preference</option>
            <option value="misconception">misconception</option>
          </select>
        </label>
        <label>Content <input type="text" value={content} onChange={(e) => setContent(e.target.value)} /></label>
        <label>Skill id (optional) <input type="text" value={skillId} onChange={(e) => setSkillId(e.target.value)} /></label>
        <button type="submit" disabled={!content.trim()}>Add</button>
      </form>
      <ErrorBox error={err} />
    </>
  );
}

function DataSection() {
  const backups = useAsync(() => api.backups(), []);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [alsoBackups, setAlsoBackups] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrap = async (fn: () => Promise<string>) => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      setMsg(await fn());
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const exportJson = () =>
    wrap(async () => {
      const res = await api.exportData();
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `mentoros-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return "Export downloaded.";
    });
  const backupNow = () =>
    wrap(async () => {
      const b = await api.backup();
      backups.reload();
      return `Backup created: ${b.name} (${fmtBytes(b.bytes)}).`;
    });
  const restore = (name: string) => {
    if (!window.confirm(`Restore backup “${name}”? Your current data is replaced, and a copy of it is added to this list first.`)) return;
    void wrap(async () => {
      await api.restore(name);
      backups.reload();
      return `Restored ${name}. Reload the app to see restored data.`;
    });
  };
  const deleteAll = () =>
    wrap(async () => {
      await api.deleteAll(alsoBackups);
      if (typeof indexedDB !== "undefined") await savePortrait(null);
      setConfirmText("");
      backups.reload();
      return alsoBackups ? "All learner data and every backup deleted." : "All learner data deleted. Backups were kept (you can restore one).";
    });
  const newest = backups.data?.reduce<string | null>((n, b) => (!n || b.created_at > n ? b.created_at : n), null);
  return (
    <>
      <p className="muted">Everything you do is stored on this computer. Take a copy, go back to an earlier one, or erase it.</p>
      <div className="actions">
        <button type="button" onClick={exportJson} disabled={busy}>Export my data (JSON)</button>
        <button type="button" onClick={backupNow} disabled={busy}>Back up now</button>
      </div>
      {msg ? <p role="status">{msg}</p> : null}
      <ErrorBox error={err} />
      <h3>Backups</h3>
      <ErrorBox error={backups.error} />
      {backups.data && backups.data.length === 0 ? <p className="muted">No backups yet. “Back up now” saves a copy you can restore from this list.</p> : null}
      {backups.data?.length && newest ? <p className="muted">{backups.data.length} {backups.data.length === 1 ? "copy" : "copies"}, {fmtBytes(backups.data.reduce((n, b) => n + b.bytes, 0))} in all. Newest: {fmtDate(newest)}.</p> : null}
      {backups.data && backups.data.length ? (
        <div className="scroll-x"><table className="data-table">
          <thead><tr><th scope="col">Name</th><th scope="col">Size</th><th scope="col">Created</th><th scope="col">Action</th></tr></thead>
          <tbody>
            {backups.data.map((b) => (
              <tr key={b.name}><td>{b.name}</td><td>{fmtBytes(b.bytes)}</td><td>{fmtDate(b.created_at)}</td>
                <td><button type="button" onClick={() => restore(b.name)} disabled={busy}>Restore</button></td></tr>
            ))}
          </tbody>
        </table></div>
      ) : null}
      <h3>Delete all data</h3>
      <form className="inline-form danger-zone" onSubmit={(e) => { e.preventDefault(); if (confirmText === "DELETE") void deleteAll(); }}>
        <label>Type <strong>DELETE</strong> to confirm <input type="text" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" /></label>
        <label><input type="checkbox" checked={alsoBackups} data-testid="delete-backups" onChange={(e) => setAlsoBackups(e.target.checked)} /> Also delete backups listed above (cannot be undone)</label>
        <p className="muted">Windows project archives are managed separately in the local backup folder.</p>
        <button type="submit" className="danger" disabled={busy || confirmText !== "DELETE"}>Delete all my data</button>
      </form>
    </>
  );
}

export function SpeechInputStatus() {
  const st = useAsync(() => sttStatus(true), []);
  if (!st.data) return null;
  return (
    <p data-testid="stt-status">
      <strong>Speech input (🎤):</strong>{" "}
      {st.data.available
        ? <>ready, offline Whisper “{st.data.model}”{canRecord() ? "" : " — but this browser can't record audio"}</>
        : <span className="muted">off. {st.data.detail}</span>}
    </p>
  );
}

function ModelStatus({ health, error }: { health: Health | null; error: string | null }) {
  if (error) return <ErrorBox error={`Backend unreachable: ${error}`} />;
  if (!health) return <Spinner label="Checking…" />;
  const l = health.llm;
  const rows: [string, string][] = [
    ["Status", health.status],
    ["API version", health.api_version],
    ["Mode", l.mode],
    ["Model", l.model],
    ["Ollama reachable", l.reachable ? "yes" : "no"],
    ["Model installed", l.model_installed ? "yes" : "no"],
    ["Loaded in memory", l.loaded ? "yes" : "no"],
    ["Context (num_ctx)", String(l.num_ctx)],
    ["Database", health.db_ok ? "ok" : "error"],
    ["Queue", health.queue.busy ? `busy, ${health.queue.waiting} waiting` : "idle"],
    ["Document search", health.features.rag],
    ["Code runner", health.features.code_runner],
    ["Native Python runner", health.features.native_python_runner],
    ["Read-aloud", health.features.voice_tts],
    ["Speech input", health.features.voice_stt],
  ];
  const marks: [string, boolean, string][] = [
    ["Ollama", l.reachable, l.reachable ? "running" : "not reachable"],
    ["Tutor model", l.model_installed, l.model_installed ? "installed" : "not installed"],
    ["In memory", l.loaded, l.loaded ? "loaded, answers start at once" : "loads with your next question"],
    ["Your data", health.db_ok, health.db_ok ? "database is fine" : "database error"],
  ];
  return (
    <>
      <ul className="marks">{marks.map(([k, ok, v]) => <li key={k}><span className={ok ? "dot ok" : "dot"} aria-hidden="true" /><span><strong>{k}</strong><small className="muted">{v}</small></span></li>)}</ul>
      {l.detail ? <p className="warning">{l.detail}</p> : null}
      <details>
        <summary>All technical details</summary>
        <table className="data-table kv">
          <tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody>
        </table>
      </details>
    </>
  );
}

const SECTIONS = [
  ["look", "Appearance"], ["character", "Character studio"], ["settings", "Preferences"], ["features", "Features"],
  ["memory", "Memory"], ["data", "Data"], ["model", "Model status"], ["health", "Health"],
] as const;

export function Settings({ health, healthError }: { health: Health | null; healthError: string | null }) {
  const [formKey, setFormKey] = useState(0);
  const jump = (id: string) => {
    const h = document.getElementById(`h-${id}`);
    h?.closest("section")?.scrollIntoView({ block: "start" });
    h?.focus({ preventScroll: true });
  };
  const body: Record<(typeof SECTIONS)[number][0], ReactNode> = {
    look: <Appearance />,
    character: <CharacterStudio onVoiceApplied={() => setFormKey((k) => k + 1)} />,
    settings: <SettingsForm key={formKey} />,
    features: <Features />,
    memory: <MemorySection />,
    data: <DataSection />,
    model: <><ModelStatus health={health} error={healthError} /><SpeechInputStatus /></>,
    health: <><p className="muted">Measured and kept on this computer only.</p><HealthDetails /></>,
  };
  return (
    <div className="page wide settings">
      <header className="screen-head">
        <span className="tile"><Icon name="settings" /></span>
        <div><h1>Settings</h1><p className="muted">How the app looks, how your tutor teaches and speaks, and what is kept on this computer.</p></div>
      </header>
      <div className="settings-split">
        <nav className="settings-nav" aria-label="Settings sections">
          {SECTIONS.map(([id, name]) => <button key={id} type="button" className="text" onClick={() => jump(id)}>{name}</button>)}
        </nav>
        <div className="settings-body">
          {SECTIONS.map(([id, name]) => <section key={id} className="panel" aria-labelledby={`h-${id}`}><h2 id={`h-${id}`} tabIndex={-1}>{name}</h2>{body[id]}</section>)}
        </div>
      </div>
    </div>
  );
}
