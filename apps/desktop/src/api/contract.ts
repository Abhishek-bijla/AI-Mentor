// COPY of contracts/api-v1.ts — do not edit here. Verified by `npm run check:contract`.
/**
 * MentorOS API contract v1 — FROZEN.
 * Source of truth for the UI. Backend mirrors these shapes in backend/app/schemas.py.
 * Any change requires bumping API_VERSION and updating both sides + contracts/openapi-v1.json.
 *
 * Transport
 *  - Base URL: same origin as the UI (backend serves the built UI at http://127.0.0.1:8765/).
 *    In Vite dev, /api is proxied to http://127.0.0.1:8765.
 *  - Every /api request except GET /api/health MUST send header  X-MentorOS-Token: <token>.
 *    The token is read from <meta name="mentoros-token" content="..."> in index.html
 *    (injected by the backend when it serves the UI), or from import.meta.env.VITE_MENTOROS_TOKEN in dev.
 *  - Errors: non-2xx with body ApiError.
 *  - All timestamps are UTC ISO-8601 strings ("2026-12-20T18:00:00Z"); UI displays local time.
 */

export const API_VERSION = "1";
export const CONTRACT_REVISION = "1.9"; // 1.1 friend/teach/voice · 1.2 character · 1.3 language · 1.4 visualizations · 1.5 realism · 1.6 caption translation · 1.7 speech-to-text + Kokoro voices · 1.8 own 3D model · 1.9 voice warm-up, Hindi Kokoro, mastered audio

export interface ApiError {
  error: {
    code: string; // e.g. "not_found", "validation_error", "model_unavailable", "model_oom", "runner_disabled", "unauthorized", "busy"
    message: string; // human readable, safe to show
    request_id?: string;
  };
}

// ---------- GET /api/health ----------
export type LlmMode = "ollama" | "fixture";
export interface Health {
  status: "ok" | "degraded";
  api_version: string;
  llm: {
    mode: LlmMode; // "fixture" = deterministic fake model; UI MUST show a visible banner
    model: string; // e.g. "gpt-oss:20b"
    reachable: boolean; // Ollama answered
    model_installed: boolean; // tag present in ollama list
    loaded: boolean; // currently resident (ollama ps)
    num_ctx: number;
    detail?: string; // advice when not reachable / not installed
  };
  db_ok: boolean;
  queue: { busy: boolean; waiting: number };
  features: {
    rag: "fts5-bm25";
    code_runner: "minipy"; // safe subset interpreter, always on
    native_python_runner: "disabled"; // no isolated sandbox; never enabled in MVP
    voice_tts: "kokoro" | "piper" | "browser-local-voices"; // highest-quality engine available on this device
    voice_stt: "faster-whisper" | "not_available"; // 1.7
  };
}

// ---------- Skills & lessons ----------
export type Difficulty = "easy" | "medium" | "hard";
export type ExerciseKind = "code" | "predict_output" | "mcq" | "short_answer";
export type SkillState = "locked" | "unlocked" | "proficient" | "mastered";

export interface MasteryProgress {
  fresh_unaided_passes: number; // distinct exercises passed on first attempt, no hints, score >= 0.8
  required_passes: number; // 3
  delayed_recall_passed: boolean;
}

export interface SkillSummary {
  id: string; // e.g. "py.loops"
  name: string;
  description: string;
  domain: string; // "python"
  prerequisites: string[]; // skill ids
  state: SkillState;
  xp: number; // XP earned in this skill
  exercises_total: number;
  exercises_solved: number;
  mastery: MasteryProgress;
}
// GET /api/skills -> SkillSummary[]

export interface ExercisePublic {
  id: string; // e.g. "py.loops.e1"
  skill_id: string;
  title: string;
  kind: ExerciseKind;
  difficulty: Difficulty;
  prompt: string; // markdown
  starter_code?: string; // for "code"
  code?: string; // for "predict_output": the program whose output must be predicted
  options?: string[]; // for "mcq"
  function_name?: string; // for "code"
  hints_total: number;
  hints_used: number; // server-tracked
  solved: boolean;
  attempts: number;
  is_transfer: boolean; // unaided transfer problem
  source: "curated" | "generated";
  xp_value: number; // XP for a verified unaided solve (0 for generated practice)
}

export interface Lesson {
  skill_id: string;
  title: string;
  analogy: string; // markdown
  explanation: string; // markdown
  worked_example: { code: string; walkthrough: string };
  exercises: ExercisePublic[];
}
// GET /api/skills/{skill_id}/lesson -> Lesson   (403 code "skill_locked" if locked)

// POST /api/learning/exercises/{exercise_id}/hint  body {} -> HintResponse
export interface HintResponse {
  exercise_id: string;
  hint_index: number; // 1-based
  hints_total: number;
  hint: string;
  exhausted: boolean;
}

// ---------- Attempts ----------
// POST /api/learning/attempts
export interface AttemptRequest {
  exercise_id: string;
  answer: string; // code, predicted output, chosen option index as string ("0".."n"), or text
  duration_ms: number;
}

export type ErrorCategory =
  | "none"
  | "syntax"
  | "runtime"
  | "logic"
  | "concept"
  | "prerequisite"
  | "inefficiency"
  | "repeated"
  | "unsupported";

export interface TestResult {
  name: string; // e.g. "add(2, 3)"
  passed: boolean;
  expected: string;
  actual: string;
  error?: string;
}

export interface Diagnosis {
  category: ErrorCategory;
  detail: string; // deterministic explanation
  line?: number;
  confirm_question?: string; // short follow-up question when diagnosis is uncertain
}

export interface XpEvent {
  event_key: string;
  amount: number;
  reason: string;
  created_at: string;
}

export interface AttemptResult {
  attempt_id: number;
  exercise_id: string;
  correct: boolean;
  score: number; // 0..1
  tests: TestResult[];
  diagnosis: Diagnosis;
  aid_level: number; // hints used for this exercise
  first_attempt: boolean;
  xp_awarded: XpEvent[]; // empty if nothing new (idempotent)
  skill: SkillSummary; // updated
  review_scheduled_for?: string;
  output?: string; // program stdout from MiniPy when relevant
  steps?: number;
}

// POST /api/learning/attempts/{attempt_id}/feedback  body {} -> TutorFeedback   (LLM, schema-validated; may take long)
export interface TutorFeedback {
  attempt_id: number;
  source: "model" | "fallback"; // fallback = deterministic template when model unavailable/invalid
  summary: string;
  misconception: string;
  next_step: string;
  encouragement: string;
}

// POST /api/learning/practice/{skill_id}  body {} -> ExercisePublic
// Generates a NEW comparable predict_output exercise (verified by MiniPy). source "generated", xp_value 0.

// ---------- Chat (SSE) ----------
export type TutorRole = "teacher" | "analyst" | "examiner" | "planner" | "memory" | "coach" | "friend";
// "friend" (1.1): calm, warm study-buddy persona; default for teach-from-book.
// POST /api/chat/stream  (Accept: text/event-stream) body ChatRequest
export interface ChatRequest {
  session_id?: number; // omit to create
  message: string;
  role: TutorRole;
  skill_id?: string;
  exercise_id?: string; // marks exercise as aided (counts as 1 hint level)
  use_documents: boolean;
  document_ids?: string[];
  /** 1.1: teach-from-book. The tutor teaches this page step by step using its full text; citations = that page. */
  teach?: { document_id: string; page: number };
}
/** SSE events (event: <name>\ndata: <json>):
 *  meta    {request_id, session_id, queue_position, citations: Citation[]}
 *  status  {state: "queued"|"loading_model"|"thinking"|"generating"}
 *  token   {text}
 *  done    {message_id, tokens, first_token_ms, total_ms, tokens_per_sec}
 *  error   ApiError["error"]
 */
// POST /api/chat/cancel/{request_id} -> {cancelled: boolean}
export interface Citation {
  chunk_id: string; // "<doc_id>:<page>:<idx>"
  document_id: string;
  title: string;
  page: number; // 1-based
  snippet: string;
  score: number;
}
export interface ChatSession { id: number; title: string; created_at: string; updated_at: string }
export interface ChatMessage {
  id: number; session_id: number; role: "user" | "assistant"; tutor_role?: TutorRole;
  content: string; citations: Citation[]; created_at: string;
}
// GET /api/chat/sessions -> ChatSession[]
// GET /api/chat/sessions/{id}/messages -> ChatMessage[]
// DELETE /api/chat/sessions/{id} -> {deleted: true}

// ---------- Documents / RAG ----------
export interface DocumentInfo {
  id: string; title: string; filename: string; pages: number; chunks: number;
  bytes: number; created_at: string; warning?: string; // e.g. "no extractable text (scanned PDF? OCR not supported)"
}
// POST /api/documents/import  multipart/form-data field "file" (.pdf .txt .md, <= 5 GB) -> DocumentInfo
// GET /api/documents -> DocumentInfo[]
// DELETE /api/documents/{id} -> {deleted: true}
// GET /api/documents/search?q=...&k=5 -> Citation[]
// 1.1: GET /api/documents/{id}/pages -> DocumentPage[]   (table of contents for "Teach me this book")
export interface DocumentPage { page: number; heading: string; chars: number }
// POST /api/documents/{id}/quiz body {n: number (1-5), page?: number (1.2: only that page)} -> QuizQuestion[]
export interface QuizQuestion {
  exercise_id: string; // answer via POST /api/learning/attempts (answer = option index)
  question: string; options: string[];
  evidence: string; // verbatim quote from the document
  citation: Citation;
  label: "AI-generated practice — answer key is an estimate";
}

// ---------- Reviews (spaced recall) ----------
export interface ReviewItem {
  id: number; skill_id: string; skill_name: string; due_at: string; interval_days: number;
  exercise: ExercisePublic;
}
// GET /api/reviews/due -> ReviewItem[]
// GET /api/reviews/upcoming -> {id, skill_id, skill_name, due_at, interval_days}[]
// POST /api/reviews/complete body {review_id, answer, duration_ms} -> ReviewResult
export interface ReviewResult {
  review_id: number; correct: boolean; tests: TestResult[]; diagnosis: Diagnosis;
  xp_awarded: XpEvent[]; next_due_at: string; next_interval_days: number; skill: SkillSummary;
}

// ---------- Progress / game ----------
export interface SpeedStat {
  skill_id: string; difficulty: Difficulty; samples: number; median_ms: number;
  accuracy: number; // must be >= 0.8 for speed comparisons to be shown
  trend: "faster" | "slower" | "steady" | "insufficient_data";
}
export interface Quest { id: string; title: string; progress: number; target: number; done: boolean }
export interface Progress {
  xp_total: number;
  level: number; // threshold for level L = 100*L*(L-1)/2
  level_floor_xp: number; next_level_xp: number;
  skills: SkillSummary[];
  recent_xp: XpEvent[];
  speed: SpeedStat[];
  quests: Quest[];
  attempts_total: number; accuracy: number;
  reviews_due: number;
  error_breakdown: { category: ErrorCategory; count: number }[];
}
// GET /api/progress -> Progress
// GET /api/xp/ledger -> XpEvent[]

// ---------- Memory ----------
export interface MemoryItem { id: number; kind: "misconception" | "preference" | "note"; content: string; skill_id?: string; created_at: string }
// GET /api/memory -> MemoryItem[] ; POST /api/memory {kind, content, skill_id?} -> MemoryItem ; DELETE /api/memory/{id}

// ---------- Settings & data ----------
export interface Settings {
  explanation_style: "simple" | "detailed" | "socratic";
  num_ctx: number; // 2048..32768, default 4096
  think_level: "low" | "medium" | "high";
  tts_enabled: boolean;
  learner_name: string;
  // 1.1 voice
  voice_engine: "auto" | "kokoro" | "piper" | "browser";
  voice_id: string; // piper voice id or browser voice name; "" = default
  voice_preset: VoicePreset;
  voice_rate: number; // 0.5..2.0 (1 = normal)
  voice_pitch: number; // 0.0..2.0 (1 = normal; browser engine only, piper ignores pitch)
  character: TutorCharacter; // 1.2
  /** 1.3: tutor language. "auto" mirrors the learner (English / Hinglish in Roman letters / Hindi in Devanagari).
   *  Code and programming terms always stay in English. Default "auto". */
  language: TutorLanguage;
}
export type TutorLanguage = "auto" | "english" | "hinglish" | "hindi";

/** 1.2: the learner's customizable, ORIGINAL anime-style tutor character (drawn by the UI as SVG).
 *  personality also changes how the model talks (persona prompt). Colors are "#rrggbb". */
export type CharacterPersonality = "calm_friend" | "cheerful" | "wise_mentor" | "playful_rival" | "cool_senpai" | "shy_genius";
export interface TutorCharacter {
  name: string; // 1..30 chars
  personality: CharacterPersonality;
  hair_style: "long" | "short" | "twin_tails" | "ponytail" | "spiky" | "bob";
  hair_color: string;
  eye_color: string;
  skin_tone: string;
  outfit_color: string;
  accessory: "none" | "glasses" | "ribbon" | "headphones" | "cat_ears" | "star_clip";
}
/** Avatar expression the UI derives from app state (not sent to the backend). */
export type CharacterMood = "idle" | "listening" | "thinking" | "talking" | "happy" | "encouraging" | "surprised";
export type VoicePreset = "calm_friend" | "cheerful_anime" | "wise_mentor" | "storyteller" | "energetic_coach" | "robot" | "custom";
/** Preset → default rate/pitch. The UI applies these when a preset is chosen; "custom" keeps user values. */
export const VOICE_PRESETS: Record<Exclude<VoicePreset, "custom">, { label: string; rate: number; pitch: number }> = {
  calm_friend: { label: "Calm friend", rate: 0.9, pitch: 1.0 },
  cheerful_anime: { label: "Cheerful anime-style", rate: 1.1, pitch: 1.45 },
  wise_mentor: { label: "Wise mentor", rate: 0.85, pitch: 0.8 },
  storyteller: { label: "Storyteller", rate: 0.95, pitch: 1.1 },
  energetic_coach: { label: "Energetic coach", rate: 1.2, pitch: 1.15 },
  robot: { label: "Robot", rate: 1.0, pitch: 0.4 },
};

// 1.1: GET /api/voice/voices -> VoiceCatalog
export interface VoiceCatalog {
  // 1.9: `loaded` = engine already in memory; Hindi voices (language "hi") appear only when present in the local pack.
  kokoro?: { available: boolean; loaded?: boolean; voices: { id: string; name: string; language: string }[] };
  piper: { available: boolean; detail?: string; voices: { id: string; name: string; language: string }[] };
}
// 1.1: POST /api/voice/speak body {text (<= 2000 chars), voice_id, rate} -> audio/wav bytes (local neural engine selected by voice ID).
//      1.9: the WAV is mastered (trim, loudness -19 dBFS, limiter, fades); header X-MentorOS-Audio: mastered.
//      503 code "voice_unavailable" if Piper is not installed -> UI falls back to browser local voices.
// 1.7: GET /api/voice/stt -> SttStatus
//      POST /api/voice/transcribe?language=auto|english|hindi|hinglish  multipart field "audio" (webm/ogg/wav, <= 15 MB,
//      <= ~120 s) -> Transcript. Offline faster-whisper; the recording is deleted right after transcription.
//      Errors: 503 stt_unavailable, 409 stt_busy, 413 audio_too_large, 422 audio_unreadable / validation_error.
export interface SttStatus {
  available: boolean; detail?: string; model?: string; loaded?: boolean;
  /** 1.9: background voice warm-up (Whisper + Kokoro loaded once after start when RAM allows). */
  warm_up?: { state: "pending" | "running" | "done" | "skipped" | "off"; stt: boolean; kokoro: boolean; detail: string };
}
export interface Transcript { text: string; language: string; duration_s: number; elapsed_s: number; model: string }
// 1.8: the learner's own 3D tutor model (VRM 0.x/1.0, e.g. from VRoid Studio), stored privately in data/avatar/.
//      GET /api/avatar/model -> AvatarModelStatus
//      POST /api/avatar/model multipart field "file" (.vrm/.glb, <= 100 MB; binary glTF 2.0 with a VRM extension and
//        every buffer/image embedded) -> AvatarModelStatus. 422 not_vrm | external_reference, 413 too_large.
//      GET /api/avatar/model/file -> model/gltf-binary bytes ; DELETE /api/avatar/model -> {deleted: true}
export interface AvatarModelStatus { available: boolean; bytes?: number; name?: string; title?: string; vrm_version?: "0.x" | "1.0" | "" }
// GET /api/settings -> Settings ; PUT /api/settings Partial<Settings> -> Settings
// GET /api/data/export -> JSON file (all learner data)
// POST /api/data/backup -> {name, bytes} ; GET /api/data/backups -> {name, bytes, created_at}[]
// POST /api/data/restore {name} -> {restored: true}
// DELETE /api/data body {confirm: "DELETE"} -> {deleted: true}

// ---------- Tools ----------
// POST /api/tools/run body {tool: "minipy", code: string, trace?: boolean} -> RunResult
// tool "python_native" -> 403 code "runner_disabled"
export interface TraceStep { line: number; vars: Record<string, string>; output_len: number }
export interface RunResult {
  ok: boolean; output: string; error?: string; error_line?: number; steps: number;
  trace?: TraceStep[]; // first 200 steps
  truncated: boolean;
}

// =====================================================================================================================
// 1.4: VISUALIZATION ENGINE (additive)
// Accurate, computed visual explanations. The LLM only picks a template + parameters (schema-validated); every frame
// is computed by deterministic backend code. Blender renders only from trusted templates. No LLM-written code is run.
// =====================================================================================================================
export type VizEngine =
  | "array"      // binary search, sorting: frames ArrayFrame
  | "structure"  // stack, queue, linked list, BST: frames GraphFrame
  | "plot"       // y = f(x) with sliders: frames PlotFrame
  | "physics"    // projectile, pendulum: frames PhysicsFrame
  | "cpu"        // fetch-decode-execute: frames CpuFrame
  | "neural"     // forward propagation: frames NeuralFrame
  | "model3d"    // labeled 3D model (Three.js): frames Model3dFrame, scene Model3dScene
  | "trace"      // learner code vs reference, from MiniPy traces: frames TraceFrame
  | "text";      // fallback: steps only (explanation text), no frames

export type VizQuality = "low" | "medium" | "high";
/** computed = frames come from exact algorithms/simulations; illustrative = simplified picture (e.g. 3D model shapes). */
export type VizAccuracy = "computed" | "illustrative";

export interface VizParamSpec {
  name: string; label: string; kind: "number" | "text" | "choice";
  min?: number; max?: number; step?: number; choices?: string[]; default: number | string;
}
export interface VizQuestion { prompt: string; options: string[]; answer_index: number; explanation: string }
export interface VizStep {
  frame: number;            // index into frames where this step starts
  caption: string;          // short on-screen caption
  narration: string;        // sentence(s) to read aloud (same language as caption)
  question?: VizQuestion;   // player pauses here and asks; answering never changes XP
}

export interface Visualization {
  id: string;               // "viz_<hex>"
  template: string;         // e.g. "binary_search", "projectile", "dc_motor"
  title: string;
  topic: string;            // the learner's request
  engine: VizEngine;
  accuracy: VizAccuracy;
  accuracy_note: string;    // shown in UI, e.g. "Frames computed by running the algorithm" / "Simplified illustrative model"
  router: "model" | "keywords"; // how the template was chosen
  quality: VizQuality;
  params: Record<string, number | string>;
  param_schema: VizParamSpec[];  // sliders/inputs; changing them calls POST /api/viz/{id}/params
  scene: Record<string, unknown>; // engine-specific static data (see below)
  frames: unknown[];             // engine-specific frames (see below)
  steps: VizStep[];
  fps: number;                   // suggested playback rate for frames at 1x
  created_at: string;
  renders: VizRender[];          // Blender renders produced so far
  fallback_reason?: string;      // set when engine "text" was used because generation failed
}
export interface VizRender { kind: "png" | "mp4"; url: string; quality: VizQuality; created_at: string } // url is /api/viz/{id}/files/{name}

// ---- frame shapes ----
export interface ArrayFrame { array: number[]; pointers: Record<string, number>; highlight: number[]; sorted: number[]; found?: number; compare?: [number, number] }
export interface GraphNode { id: string; label: string; x: number; y: number; highlight?: boolean } // x,y in 0..1
export interface GraphFrame { nodes: GraphNode[]; edges: { from: string; to: string; label?: string }[]; note?: string }
export interface PlotFrame { series: { label: string; points: [number, number][] }[]; markers?: { x: number; y: number; label: string }[] }
// plot scene: { x_range:[n,n], y_range:[n,n], expressions: string[] }
export interface PhysicsFrame {
  t: number; bodies: { id: string; x: number; y: number; vx?: number; vy?: number }[]; trail?: [number, number][];
  readouts: Record<string, number>;
  /** 1.5: computed energy bars in joules (per kg when mass is 1 kg), e.g. {kinetic, potential, total} */
  energy?: Record<string, number>;
  /** 1.5: vectors to draw at a body, e.g. velocity components, gravity; length in metres (or m/s scaled by the UI) */
  vectors?: { body: string; dx: number; dy: number; label: string; kind: "velocity" | "force" | "component" }[];
}
// physics scene: { kind: "projectile"|"pendulum", bounds: {xmin,xmax,ymin,ymax}, pivot?: [x,y], units: "m" }
export interface CpuFrame { phase: "fetch" | "decode" | "execute"; pc: number; ir: string; registers: Record<string, number>; memory: number[]; flags: Record<string, boolean>; active: string[]; output: number[] }
// cpu scene: { program: { addr: number; text: string }[], memory_size: number }
export interface NeuralFrame { activations: (number | null)[][]; active: [number, number] | null; z?: number; formula?: string }
// neural scene: { layers: number[]; weights: number[][][]; biases: number[][]; activation: "sigmoid"|"relu"; input: number[] }
export interface Model3dPart {
  id: string; name: string; description: string;
  shape: "box" | "sphere" | "cylinder" | "cone" | "torus";
  size: number[];            // box [w,h,d]; sphere [r]; cylinder/cone [radius, height]; torus [radius, tube]
  position: [number, number, number]; rotation: [number, number, number]; // radians
  color: string; explode: [number, number, number]; // offset applied in exploded view
  /** 1.5 (optional): physically based material. Defaults: metalness 0.1, roughness 0.6, opacity 1. */
  material?: { metalness?: number; roughness?: number; opacity?: number; emissive?: string };
  /** 1.5 (optional): extra smooth-shading/bevel hint for renderers. */
  smooth?: boolean;
  /** 1.5 (optional): part id this part is attached to; moves with that part's frame transform. */
  attached_to?: string;
}
export interface Model3dScene {
  parts: Model3dPart[]; camera: [number, number, number]; cross_section_axis: "x" | "y" | "z";
  environment?: "studio" | "lab";   // 1.5: lighting preset (soft shadows, ground plane, sky-like ambient)
  segments?: number;                 // geometry detail for the chosen quality
}
export interface Model3dFrame {
  focus: string | null; exploded: number; cut: number | null; // exploded 0..1; cut = clip plane position or null
  /** 1.5: computed per-frame motion (e.g. slider-crank kinematics, spinning rotor), applied on top of the part's
   *  base position/rotation BEFORE the explode offset. Parts with attached_to inherit their parent's transform. */
  transforms?: Record<string, { position?: [number, number, number]; rotation?: [number, number, number] }>;
  caption_parts?: string[]; // part ids to label on screen during this frame
}
export interface TraceFrame { left: { line: number; vars: Record<string, string>; output: string } | null; right: { line: number; vars: Record<string, string>; output: string } | null; diverged: boolean }
// trace scene: { left_title, right_title, left_code, right_code, call: string }

// ---- endpoints ----
// GET  /api/viz/templates -> {template, title, engine, accuracy, keywords: string[], param_schema}[]
// POST /api/viz/generate  body {prompt: string(<=500), quality?: VizQuality, template?: string, params?: {...}} -> Visualization
//      (cached: same template+params+quality returns the saved one; still works offline; LLM failure → keyword router;
//       no match → engine "text" with fallback_reason)
// GET  /api/viz            -> VizSummary[] (saved/cached, newest first)
// GET  /api/viz/{id}       -> Visualization
// DELETE /api/viz/{id}     -> {deleted: true}
// POST /api/viz/{id}/params body {params} -> Visualization (new or cached id; validated against param_schema)
// POST /api/viz/from-attempt/{attempt_id} -> Visualization (engine "trace": learner code vs reference on the first failing test;
//      403 for curated reference code if the exercise isn't solved yet → right side shows expected values only)
// POST /api/viz/{id}/render body {quality: VizQuality, kind: "png"|"mp4"} -> VizJob   (Blender, trusted template; model3d only)
// GET  /api/viz/jobs/{job_id} -> VizJob ; POST /api/viz/jobs/{job_id}/cancel -> {cancelled: boolean}
// GET  /api/viz/{id}/files/{name} -> the rendered file (png/mp4)
// GET  /api/viz/capabilities -> {blender: {available: boolean, version?: string, detail?: string}, ffmpeg: boolean,
//                               recommended_quality: VizQuality, memory_gb: number}
// 1.6: POST /api/viz/{id}/translate body {language: "english"|"hinglish"|"hindi"} -> VizTranslation
//      GPT-OSS translation of steps (captions, narration, questions), accepted only if every number is preserved and
//      step/option counts match; cached per language. 503 "translation_unavailable" → keep the English steps.
export interface VizTranslation { language: "english" | "hinglish" | "hindi"; steps: VizStep[]; source: "original" | "model"; label: "" | "AI-translated" }
export interface VizSummary { id: string; title: string; template: string; engine: VizEngine; created_at: string }
export interface VizJob { id: string; viz_id: string; status: "queued" | "running" | "done" | "failed" | "cancelled"; progress: number; message: string; render?: VizRender }
