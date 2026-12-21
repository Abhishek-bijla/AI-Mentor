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
} from "./contract";
import { SseParser } from "./sse";

export const TOKEN_HEADER = "X-MentorOS-Token";

/** Error thrown for any failed API call. `code` follows the contract's ApiError codes. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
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
}

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, signal } = opts;
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  const headers = buildHeaders(path, { Accept: "application/json" });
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
}
export type ChatStatusState = "queued" | "loading_model" | "thinking" | "generating";
export interface StatusEvent { state: ChatStatusState }
export interface TokenEvent { text: string }
export interface DoneEvent {
  message_id: number;
  tokens: number;
  first_token_ms: number;
  total_ms: number;
  tokens_per_sec: number;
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
  feedback: (attemptId: number) => request<TutorFeedback>(`/api/learning/attempts/${attemptId}/feedback`, { method: "POST", body: {} }),
  practice: (skillId: string) => request<ExercisePublic>(`/api/learning/practice/${enc(skillId)}`, { method: "POST", body: {} }),

  chatCancel: (requestId: string) => request<{ cancelled: boolean }>(`/api/chat/cancel/${enc(requestId)}`, { method: "POST", body: {} }),
  sessions: () => request<ChatSession[]>("/api/chat/sessions"),
  messages: (id: number) => request<ChatMessage[]>(`/api/chat/sessions/${id}/messages`),
  deleteSession: (id: number) => request<{ deleted: true }>(`/api/chat/sessions/${id}`, { method: "DELETE" }),

  avatarModel: () => request<AvatarModelStatus>("/api/avatar/model"),
  uploadAvatarModel: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<AvatarModelStatus>("/api/avatar/model", { method: "POST", body: fd });
  },
  deleteAvatarModel: () => request<{ deleted: true }>("/api/avatar/model", { method: "DELETE" }),
  avatarModelFile: async (): Promise<ArrayBuffer> => (await requestRaw("/api/avatar/model/file")).arrayBuffer(),
  sttStatus: () => request<SttStatus>("/api/voice/stt"),
  transcribe: (audio: Blob, language: "auto" | "english" | "hindi" | "hinglish" = "auto", signal?: AbortSignal) => {
    const fd = new FormData();
    const ext = audio.type.includes("ogg") ? "ogg" : audio.type.includes("wav") ? "wav" : audio.type.includes("mp4") ? "mp4" : "webm";
    fd.append("audio", audio, `recording.${ext}`);
    return request<Transcript>(`/api/voice/transcribe?language=${enc(language)}`, { method: "POST", body: fd, signal });
  },
  documents: () => request<DocumentInfo[]>("/api/documents"),
  importDocument: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<DocumentInfo>("/api/documents/import", { method: "POST", body: fd });
  },
  deleteDocument: (id: string) => request<{ deleted: true }>(`/api/documents/${enc(id)}`, { method: "DELETE" }),
  searchDocuments: (q: string, k = 5) => request<Citation[]>(`/api/documents/search?q=${enc(q)}&k=${k}`),
  documentPages: (id: string) => request<DocumentPage[]>(`/api/documents/${enc(id)}/pages`),
  quiz: (id: string, n = 3, page?: number) =>
    request<QuizQuestion[]>(`/api/documents/${enc(id)}/quiz`, { method: "POST", body: page == null ? { n } : { n, page } }),

  reviewsDue: () => request<ReviewItem[]>("/api/reviews/due"),
  reviewsUpcoming: () => request<UpcomingReview[]>("/api/reviews/upcoming"),
  completeReview: (body: { review_id: number; answer: string; duration_ms: number }) =>
    request<ReviewResult>("/api/reviews/complete", { method: "POST", body }),

  progress: () => request<Progress>("/api/progress"),
  ledger: () => request<XpEvent[]>("/api/xp/ledger"),

  memory: () => request<MemoryItem[]>("/api/memory"),
  addMemory: (body: { kind: MemoryItem["kind"]; content: string; skill_id?: string }) =>
    request<MemoryItem>("/api/memory", { method: "POST", body }),
  deleteMemory: (id: number) => request<unknown>(`/api/memory/${id}`, { method: "DELETE" }),

  settings: () => request<Settings>("/api/settings"),
  saveSettings: (s: Partial<Settings>) => request<Settings>("/api/settings", { method: "PUT", body: s }),

  voices: () => request<VoiceCatalog>("/api/voice/voices"),
  speak: (body: { text: string; voice_id: string; rate: number }, signal?: AbortSignal) => requestBlob("/api/voice/speak", body, signal),

  vizTemplates: () => request<VizTemplateInfo[]>("/api/viz/templates"),
  vizCapabilities: () => request<VizCapabilities>("/api/viz/capabilities"),
  vizGenerate: (body: { prompt: string; quality?: VizQuality; template?: string; params?: Record<string, number | string> }, signal?: AbortSignal) =>
    request<Visualization>("/api/viz/generate", { method: "POST", body, signal }),
  vizList: () => request<VizSummary[]>("/api/viz"),
  vizGet: (id: string) => request<Visualization>(`/api/viz/${enc(id)}`),
  vizDelete: (id: string) => request<{ deleted: true }>(`/api/viz/${enc(id)}`, { method: "DELETE" }),
  vizParams: (id: string, params: Record<string, number | string>, signal?: AbortSignal) =>
    request<Visualization>(`/api/viz/${enc(id)}/params`, { method: "POST", body: { params }, signal }),
  vizFromAttempt: (attemptId: number) => request<Visualization>(`/api/viz/from-attempt/${attemptId}`, { method: "POST", body: {} }),
  vizRender: (id: string, body: { quality: VizQuality; kind: "png" | "mp4" }) => request<VizJob>(`/api/viz/${enc(id)}/render`, { method: "POST", body }),
  vizTranslate: (id: string, language: "english" | "hinglish" | "hindi", signal?: AbortSignal) =>
    request<VizTranslation>(`/api/viz/${enc(id)}/translate`, { method: "POST", body: { language }, signal }),
  vizJob: (jobId: string) => request<VizJob>(`/api/viz/jobs/${enc(jobId)}`),
  vizJobCancel: (jobId: string) => request<{ cancelled: boolean }>(`/api/viz/jobs/${enc(jobId)}/cancel`, { method: "POST", body: {} }),

  exportData: () => requestRaw("/api/data/export"),
  backup: () => request<{ name: string; bytes: number }>("/api/data/backup", { method: "POST", body: {} }),
  backups: () => request<BackupInfo[]>("/api/data/backups"),
  restore: (name: string) => request<{ restored: true }>("/api/data/restore", { method: "POST", body: { name } }),
  deleteAll: (includeBackups = false) =>
    request<{ deleted: true }>("/api/data", { method: "DELETE", body: { confirm: "DELETE", include_backups: includeBackups } }),

  run: (code: string) => request<RunResult>("/api/tools/run", { method: "POST", body: { tool: "minipy", code, trace: true } }),
};

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return `${e.message} [${e.code}${e.requestId ? ", request " + e.requestId : ""}]`;
  if (e instanceof Error) return e.message;
  return String(e);
}
