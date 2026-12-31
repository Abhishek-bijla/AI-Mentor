/** Typed client for the MentorOS local API (same origin). See ./contract.ts (frozen copy). */
import type {
  ApiError as ApiErrorBody,
  AttemptRequest,
  AttemptResult,
  ChatMessage,
  ChatRequest,
  ChatSession,
  Citation,
  DocumentInfo,
  DocumentPage,
  ExercisePublic,
  Health,
  HintResponse,
  Lesson,
  MemoryItem,
  Progress,
  QuizQuestion,
  ReviewItem,
  ReviewResult,
  RunResult,
  Settings,
  SkillSummary,
  TutorFeedback,
  VoiceCatalog,
  Visualization,
  VizJob,
  VizParamSpec,
  VizQuality,
  VizSummary,
  VizTranslation,
  SttStatus,
  AvatarModelStatus,
  Transcript,
  VizAccuracy,
  VizEngine,
  XpEvent,
  DocumentPageText,
  HomeView,
  BookChapters,
  Chapter,
  Remembering,
  ChapterCheck,
  LessonAction,
  LessonReview,
  LessonSummary,
  LessonView,
  SourceMode,
  Exam,
  ExamSummary,
  Flashcard,
  Note,
  StudyPlan,
  Diagnostics,
  Flag,
  NoteTitle,
  TutorRole,
} from "./contract";
import { SseParser } from "./sse";

export const TOKEN_HEADER = "X-MentorOS-Token";

/** Error thrown for any failed API call. `code` follows the contract's ApiError codes. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
  retryAfterMs?: number;
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export function getToken(): string {
  if (typeof document !== "undefined") {
    const meta = document.querySelector('meta[name="mentoros-token"]');
    const v = meta?.getAttribute("content")?.trim();
    if (v) return v;
  }
  const envToken = import.meta.env.VITE_MENTOROS_TOKEN as string | undefined;
  return envToken ?? "";
}

function needsToken(path: string): boolean {
  return !(path === "/api/health" || path.startsWith("/api/health?"));
}

export function buildHeaders(path: string, extra?: Record<string, string>): Headers {
  const h = new Headers(extra);
  if (needsToken(path)) h.set(TOKEN_HEADER, getToken());
  return h;
}

async function toApiError(res: Response): Promise<ApiError> {
  const e = await readApiError(res);
  const after = Number(res.headers?.get("Retry-After"));
  if (after > 0) e.retryAfterMs = after * 1000;
  return e;
}

async function readApiError(res: Response): Promise<ApiError> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error body */
  }
  const err = (body as ApiErrorBody | null)?.error;
  if (err && typeof err.code === "string" && typeof err.message === "string") {
    return new ApiError(res.status, err.code, err.message, err.request_id);
  }
  return new ApiError(res.status, "http_" + res.status, `Request failed (HTTP ${res.status})`);
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  /** Give up after this long. Reading takes 20 s at most, saving a minute; work for the model gets longer. 0 = no limit. */
  timeoutMs?: number;
  /** Send a key, so that sending the same request again can't create the thing twice. */
  once?: boolean;
}

const MODEL_MS = 300_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Requests being read right now. Asking for the same thing twice at once gives both the same answer. */
const reading = new Map<string, Promise<unknown>>();

/** Reading is tried up to three times when the server can't be reached or is busy, with a longer, slightly random pause each time.
 *  Saving is only tried again when a key makes that safe. */
export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { method = "GET", signal } = opts;
  const read = method === "GET";
  if (!read) reading.clear(); // an answer from before this change would be out of date
  else if (!signal && reading.has(path)) return reading.get(path) as Promise<T>;
  const key = opts.once ? crypto.randomUUID() : undefined;
  const run = async (): Promise<T> => {
    for (let n = 0; ; n++) {
      try {
        return await send<T>(path, opts, key);
      } catch (e) {
        const again = e instanceof ApiError && (e.code === "network_error" || e.code === "slow_down" || e.status === 503 && e.code === "try_again");
        if (!again || !(read || key) || n >= 2 || path.startsWith("/api/health") || signal?.aborted) throw e;
        await wait(Math.min(4000, Math.max(e.retryAfterMs ?? 0, 250 * 2 ** n) * (1 + Math.random() / 2)));
      }
    }
  };
  if (!read || signal) return run();
  const p = run().finally(() => { if (reading.get(path) === p) reading.delete(path); });
  reading.set(path, p);
  return p;
}

async function send<T>(path: string, opts: RequestOptions, key?: string): Promise<T> {
  const { method = "GET", body, signal } = opts;
  const limit = opts.timeoutMs ?? (method === "GET" ? 20_000 : 60_000);
  const stop = new AbortController();
  const forward = () => stop.abort();
  if (signal?.aborted) stop.abort();
  signal?.addEventListener("abort", forward, { once: true });
  let late = false;
  const timer = limit ? setTimeout(() => { late = true; stop.abort(); }, limit) : undefined;
  try {
    return await sendOnce<T>(path, method, body, stop.signal, key);
  } catch (e) {
    if (late) throw new ApiError(0, "timeout", "This took too long, so the app stopped waiting. Try again.");
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forward);
  }
}

async function sendOnce<T>(path: string, method: string, body: unknown, signal: AbortSignal, key?: string): Promise<T> {
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  const headers = buildHeaders(path, { Accept: "application/json", ...(key ? { "Idempotency-Key": key } : {}) });
  let payload: BodyInit | undefined;
  if (body !== undefined) {
    if (isForm) payload = body as FormData;
    else {
      headers.set("Content-Type", "application/json");
      payload = JSON.stringify(body);
    }
  }
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: payload, signal });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw e;
    throw new ApiError(0, "network_error", "Cannot reach the MentorOS backend: " + String((e as Error)?.message ?? e));
  }
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(res.status, "invalid_json", "The backend returned a response that is not valid JSON");
  }
}

/** Fetch a raw Response (e.g. file download) with auth; throws ApiError on non-2xx. */
export async function requestRaw(path: string): Promise<Response> {
  const res = await fetch(path, { headers: buildHeaders(path) });
  if (!res.ok) throw await toApiError(res);
  return res;
}

/** POST JSON and return the binary body (e.g. audio/wav) as a Blob; throws ApiError on non-2xx. */
export async function requestBlob(path: string, body: unknown, signal?: AbortSignal): Promise<Blob> {
  const headers = buildHeaders(path, { "Content-Type": "application/json" });
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers, body: JSON.stringify(body), signal });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw e;
    throw new ApiError(0, "network_error", "Cannot reach the MentorOS backend: " + String((e as Error)?.message ?? e));
  }
  if (!res.ok) throw await toApiError(res);
  return res.blob();
}

// ---------- Chat SSE ----------
export interface MetaEvent {
  request_id: string;
  session_id: number;
  queue_position: number;
  citations: Citation[];
  source_mode?: SourceMode;
  evidence?: "book" | "none" | "general";
  conflict?: boolean;
  lesson_id?: string | null;
}
export type ChatStatusState = "queued" | "loading_model" | "thinking" | "generating" | "retrying";
export interface StatusEvent { state: ChatStatusState }
export interface TokenEvent { text: string }
export interface DoneEvent {
  message_id: number;
  tokens: number;
  first_token_ms: number;
  total_ms: number;
  tokens_per_sec: number;
  finish_reason?: "stop" | "length" | "no_evidence";
  final_text?: string;
  used?: number[];
  removed_refs?: number[];
  unknown_pages?: number[];
  step?: number | null;
  retried?: boolean;
}

export interface ChatHandlers {
  onMeta?: (m: MetaEvent) => void;
  onStatus?: (s: StatusEvent) => void;
  onToken?: (t: TokenEvent) => void;
  onDone?: (d: DoneEvent) => void;
  onError?: (e: ApiErrorBody["error"]) => void;
}

/** Dispatch one parsed SSE event to handlers. Exported for tests. */
export function dispatchChatEvent(name: string, data: string, h: ChatHandlers): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return; // ignore malformed frames
  }
  switch (name) {
    case "meta": h.onMeta?.(parsed as MetaEvent); break;
    case "status": h.onStatus?.(parsed as StatusEvent); break;
    case "token": h.onToken?.(parsed as TokenEvent); break;
    case "done": h.onDone?.(parsed as DoneEvent); break;
    case "error": h.onError?.(parsed as ApiErrorBody["error"]); break;
    default: break;
  }
}

/** POST /api/chat/stream and parse the SSE body incrementally. Resolves when the stream ends. */
export async function streamChat(req: ChatRequest, handlers: ChatHandlers, signal: AbortSignal): Promise<void> {
  const path = "/api/chat/stream";
  const headers = buildHeaders(path, { Accept: "text/event-stream", "Content-Type": "application/json" });
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers, body: JSON.stringify(req), signal });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw e;
    throw new ApiError(0, "network_error", "Cannot reach the MentorOS backend: " + String((e as Error)?.message ?? e));
  }
  if (!res.ok) throw await toApiError(res);
  if (!res.body) throw new ApiError(res.status, "no_body", "Streaming response had no body");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    for (const ev of parser.push(decoder.decode(value, { stream: true }))) dispatchChatEvent(ev.event, ev.data, handlers);
  }
  for (const ev of parser.push(decoder.decode())) dispatchChatEvent(ev.event, ev.data, handlers);
  for (const ev of parser.flush()) dispatchChatEvent(ev.event, ev.data, handlers);
}

// ---------- Endpoint wrappers ----------
const enc = encodeURIComponent;

export interface UpcomingReview { id: number; skill_id: string; skill_name: string; due_at: string; interval_days: number }
export interface VizTemplateInfo { template: string; title: string; engine: VizEngine; accuracy: VizAccuracy; keywords: string[]; param_schema: VizParamSpec[] }
export interface VizCapabilities {
  blender: { available: boolean; version?: string; detail?: string };
  ffmpeg: boolean;
  recommended_quality: VizQuality;
  memory_gb: number;
}
export interface BackupInfo { name: string; bytes: number; created_at: string }

export const api = {
  health: () => request<Health>("/api/health"),

  skills: () => request<SkillSummary[]>("/api/skills"),
  lesson: (skillId: string) => request<Lesson>(`/api/skills/${enc(skillId)}/lesson`),
  hint: (exerciseId: string) => request<HintResponse>(`/api/learning/exercises/${enc(exerciseId)}/hint`, { method: "POST", body: {} }),
  attempt: (body: AttemptRequest) => request<AttemptResult>("/api/learning/attempts", { method: "POST", body }),
  feedback: (attemptId: number) => request<TutorFeedback>(`/api/learning/attempts/${attemptId}/feedback`, { method: "POST", body: {}, timeoutMs: MODEL_MS }),
  practice: (skillId: string) => request<ExercisePublic>(`/api/learning/practice/${enc(skillId)}`, { method: "POST", body: {}, timeoutMs: MODEL_MS }),

  chatPrepare: (role: TutorRole) => request<{ prepared: boolean }>("/api/chat/prepare", { method: "POST", body: { role }, timeoutMs: MODEL_MS }),
  chatCancel: (requestId: string) => request<{ cancelled: boolean }>(`/api/chat/cancel/${enc(requestId)}`, { method: "POST", body: {} }),
  sessions: (limit = 200) => request<ChatSession[]>(`/api/chat/sessions?limit=${limit}`),
  messages: (id: number) => request<ChatMessage[]>(`/api/chat/sessions/${id}/messages`),
  messagePage: (id: number, limit: number, before?: number) => request<ChatMessage[]>(`/api/chat/sessions/${id}/messages?limit=${limit}${before ? `&before=${before}` : ""}`),
  deleteSession: (id: number) => request<{ deleted: true }>(`/api/chat/sessions/${id}`, { method: "DELETE" }),

  avatarModel: () => request<AvatarModelStatus>("/api/avatar/model"),
  uploadAvatarModel: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<AvatarModelStatus>("/api/avatar/model", { method: "POST", body: fd, timeoutMs: MODEL_MS });
  },
  deleteAvatarModel: () => request<{ deleted: true }>("/api/avatar/model", { method: "DELETE" }),
  avatarModelFile: async (): Promise<ArrayBuffer> => (await requestRaw("/api/avatar/model/file")).arrayBuffer(),
  sttStatus: () => request<SttStatus>("/api/voice/stt"),
  transcribe: (audio: Blob, language: "auto" | "english" | "hindi" | "hinglish" = "auto", signal?: AbortSignal) => {
    const fd = new FormData();
    const ext = audio.type.includes("ogg") ? "ogg" : audio.type.includes("wav") ? "wav" : audio.type.includes("mp4") ? "mp4" : "webm";
    fd.append("audio", audio, `recording.${ext}`);
    return request<Transcript>(`/api/voice/transcribe?language=${enc(language)}`, { method: "POST", body: fd, signal, timeoutMs: MODEL_MS });
  },
  home: () => request<HomeView>("/api/home"),
  lessons: () => request<LessonSummary[]>("/api/lessons"),
  noteTitles: (limit: number, offset = 0, q = "") => request<NoteTitle[]>(`/api/notes?brief=1&limit=${limit}&offset=${offset}${q ? `&q=${enc(q)}` : ""}`),
  note: (id: number) => request<Note>(`/api/notes/${id}`),
  restoreNote: (id: number) => request<Note>(`/api/notes/${id}/restore`, { method: "POST" }),
  restoreCard: (id: number) => request<{ restored: true }>(`/api/cards/${id}/restore`, { method: "POST" }),
  flags: () => request<Flag[]>("/api/flags"),
  setFlag: (name: string, on: boolean) => request<Flag[]>(`/api/flags/${enc(name)}`, { method: "PUT", body: { on } }),
  diagnostics: () => request<Diagnostics>("/api/diagnostics"),
  clearErrors: () => request<unknown>("/api/diagnostics/errors", { method: "DELETE" }),
  clientError: (body: { kind: string; screen: string; place: string }) => request<unknown>("/api/diagnostics/client-error", { method: "POST", body }),
  retryFailed: (id: string) => request<VizJob>(`/api/viz/failed/${enc(id)}/retry`, { method: "POST" }),
  dismissFailed: (id: string) => request<unknown>(`/api/viz/failed/${enc(id)}`, { method: "DELETE" }),
  addNote: (n: { title: string; body: string; lesson_id?: string }) => request<Note>("/api/notes", { method: "POST", body: n, once: true }),
  saveNote: (id: number, n: { title: string; body: string; base: string }) => request<Note>(`/api/notes/${id}`, { method: "PUT", body: n }),
  deleteNote: (id: number) => request<{ deleted: true }>(`/api/notes/${id}`, { method: "DELETE" }),
  cardsFromNote: (id: number) => request<{ made: number }>(`/api/notes/${id}/cards`, { method: "POST" }),
  cards: () => request<Flashcard[]>("/api/cards"),
  suggestCards: (text: string, n: number, signal?: AbortSignal) => request<{ cards: { front: string; back: string }[] }>("/api/tools/cards", { method: "POST", body: { text, n }, timeoutMs: MODEL_MS, signal }),
  addCard: (front: string, back: string) => request<Flashcard>("/api/cards", { method: "POST", body: { front, back }, once: true }),
  reviewCard: (id: number, good: boolean) => request<Flashcard>(`/api/cards/${id}/review`, { method: "POST", body: { good } }),
  deleteCard: (id: number) => request<{ deleted: true }>(`/api/cards/${id}`, { method: "DELETE" }),
  exams: () => request<ExamSummary[]>("/api/exams"),
  exam: (id: number) => request<Exam>(`/api/exams/${id}`),
  currentExam: () => request<{ exam: Exam | null }>("/api/exams/current").then((r) => r.exam),
  startExam: (lesson_ids: string[], questions: number, minutes: number) => request<Exam>("/api/exams", { method: "POST", body: { lesson_ids, questions, minutes }, once: true }),
  answerExam: (id: number, index: number, response: Record<string, unknown>) => request<{ saved: true }>(`/api/exams/${id}/answer`, { method: "PUT", body: { index, response } }),
  finishExam: (id: number) => request<Exam>(`/api/exams/${id}/finish`, { method: "POST" }),
  plan: () => request<{ plan: StudyPlan | null }>("/api/plan").then((r) => r.plan),
  makePlan: (p: { title: string; exam_date: string; topics: string[]; chapter_ids?: number[] }) => request<{ plan: StudyPlan }>("/api/plan", { method: "POST", body: p, once: true }).then((r) => r.plan),
  tickPlan: (item: number, done: boolean) => request<{ plan: StudyPlan }>("/api/plan/tick", { method: "POST", body: { item, done } }).then((r) => r.plan),
  dropPlan: () => request<{ deleted: true }>("/api/plan", { method: "DELETE" }),
  lessonReviews: () => request<LessonReview[]>("/api/lessons/reviews"),
  matchLesson: (q: string) => request<{ lesson_id: string | null }>(`/api/lessons/match?q=${enc(q)}`),
  openLesson: (id: string) => request<LessonView>(`/api/lessons/${enc(id)}`),
  lessonAction: (id: string, action: LessonAction) => request<LessonView>(`/api/lessons/${enc(id)}/action`, { method: "POST", body: action }),
  /** Survives the page closing, so a half-written answer isn't lost. */
  saveDraftOnExit: (id: string, action: LessonAction) => {
    const path = `/api/lessons/${enc(id)}/action`;
    void fetch(path, { method: "POST", keepalive: true, headers: buildHeaders(path, { "Content-Type": "application/json" }), body: JSON.stringify(action) }).catch(() => {});
  },

  documentPage: (id: string, page: number) => request<DocumentPageText>(`/api/documents/${enc(id)}/page/${page}`),
  documentVersions: (id: string) => request<{ id: string; title: string }[]>(`/api/documents/${enc(id)}/versions`),
  documentOriginal: async (id: string): Promise<Blob> => (await requestRaw(`/api/documents/${enc(id)}/original`)).blob(),
  documents: () => request<DocumentInfo[]>("/api/documents"),
  importDocument: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<DocumentInfo>("/api/documents/import", { method: "POST", body: fd, timeoutMs: 0 });
  },
  deleteDocument: (id: string) => request<{ deleted: true }>(`/api/documents/${enc(id)}`, { method: "DELETE" }),
  searchDocuments: (q: string, k = 5, signal?: AbortSignal) => request<Citation[]>(`/api/documents/search?q=${enc(q)}&k=${k}`, { signal }),
  documentPages: (id: string) => request<DocumentPage[]>(`/api/documents/${enc(id)}/pages`),
  bookChapters: (id: string) => request<BookChapters>(`/api/documents/${enc(id)}/chapters`),
  chapters: () => request<Chapter[]>("/api/chapters"),
  remembering: () => request<Remembering>("/api/remembering"),
  renameChapter: (id: number, title: string) => request<Chapter>(`/api/chapters/${id}`, { method: "PUT", body: { title } }),
  startCheck: (chapter: number) => request<ChapterCheck>(`/api/chapters/${chapter}/check`, { method: "POST" }),
  writeQuestion: (check: number, signal?: AbortSignal) => request<ChapterCheck>(`/api/checks/${check}/question`, { method: "POST", signal, timeoutMs: 3 * MODEL_MS }),
  answerCheck: (check: number, index: number, choice: number) => request<ChapterCheck>(`/api/checks/${check}/answer`, { method: "PUT", body: { index, choice } }),
  finishCheck: (check: number) => request<ChapterCheck>(`/api/checks/${check}/finish`, { method: "POST" }),
  disputeQuestion: (check: number, index: number, wrong: boolean) => request<ChapterCheck>(`/api/checks/${check}/dispute`, { method: "PUT", body: { index, wrong } }),
  stopCheck: (check: number) => request<{ deleted: true }>(`/api/checks/${check}`, { method: "DELETE" }),
  quiz: (id: string, n = 3, page?: number) =>
    request<QuizQuestion[]>(`/api/documents/${enc(id)}/quiz`, { method: "POST", body: page == null ? { n } : { n, page }, timeoutMs: MODEL_MS }),

  reviewsDue: () => request<ReviewItem[]>("/api/reviews/due"),
  reviewsUpcoming: () => request<UpcomingReview[]>("/api/reviews/upcoming"),
  completeReview: (body: { review_id: number; answer: string; duration_ms: number }) =>
    request<ReviewResult>("/api/reviews/complete", { method: "POST", body }),

  progress: () => request<Progress>("/api/progress"),
  ledger: () => request<XpEvent[]>("/api/xp/ledger"),

  memory: () => request<MemoryItem[]>("/api/memory"),
  addMemory: (body: { kind: MemoryItem["kind"]; content: string; skill_id?: string }) =>
    request<MemoryItem>("/api/memory", { method: "POST", body, once: true }),
  deleteMemory: (id: number) => request<unknown>(`/api/memory/${id}`, { method: "DELETE" }),

  settings: () => request<Settings>("/api/settings"),
  saveSettings: (s: Partial<Settings>) => request<Settings>("/api/settings", { method: "PUT", body: s }),

  voices: () => request<VoiceCatalog>("/api/voice/voices"),
  speak: (body: { text: string; voice_id: string; rate: number }, signal?: AbortSignal) => requestBlob("/api/voice/speak", body, signal),

  vizTemplates: () => request<VizTemplateInfo[]>("/api/viz/templates"),
  vizCapabilities: () => request<VizCapabilities>("/api/viz/capabilities"),
  vizGenerate: (body: { prompt: string; quality?: VizQuality; template?: string; params?: Record<string, number | string> }, signal?: AbortSignal) =>
    request<Visualization>("/api/viz/generate", { method: "POST", body, signal, timeoutMs: MODEL_MS }),
  vizList: () => request<VizSummary[]>("/api/viz"),
  vizGet: (id: string) => request<Visualization>(`/api/viz/${enc(id)}`),
  vizDelete: (id: string) => request<{ deleted: true }>(`/api/viz/${enc(id)}`, { method: "DELETE" }),
  vizParams: (id: string, params: Record<string, number | string>, signal?: AbortSignal) =>
    request<Visualization>(`/api/viz/${enc(id)}/params`, { method: "POST", body: { params }, signal }),
  vizFromAttempt: (attemptId: number) => request<Visualization>(`/api/viz/from-attempt/${attemptId}`, { method: "POST", body: {} }),
  vizRender: (id: string, body: { quality: VizQuality; kind: "png" | "mp4" }) => request<VizJob>(`/api/viz/${enc(id)}/render`, { method: "POST", body }),
  vizTranslate: (id: string, language: "english" | "hinglish" | "hindi", signal?: AbortSignal) =>
    request<VizTranslation>(`/api/viz/${enc(id)}/translate`, { method: "POST", body: { language }, signal, timeoutMs: MODEL_MS }),
  vizJob: (jobId: string) => request<VizJob>(`/api/viz/jobs/${enc(jobId)}`),
  vizJobCancel: (jobId: string) => request<{ cancelled: boolean }>(`/api/viz/jobs/${enc(jobId)}/cancel`, { method: "POST", body: {} }),

  exportData: () => requestRaw("/api/data/export"),
  backup: () => request<{ name: string; bytes: number }>("/api/data/backup", { method: "POST", body: {}, once: true, timeoutMs: MODEL_MS }),
  backups: () => request<BackupInfo[]>("/api/data/backups"),
  restore: (name: string) => request<{ restored: true }>("/api/data/restore", { method: "POST", body: { name }, timeoutMs: MODEL_MS }),
  deleteAll: (includeBackups = false) =>
    request<{ deleted: true }>("/api/data", { method: "DELETE", body: { confirm: "DELETE", include_backups: includeBackups } }),

  run: (code: string) => request<RunResult>("/api/tools/run", { method: "POST", body: { tool: "minipy", code, trace: true } }),
};

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return `${e.message} [${e.code}${e.requestId ? ", request " + e.requestId : ""}]`;
  if (e instanceof Error) return e.message;
  return String(e);
}
