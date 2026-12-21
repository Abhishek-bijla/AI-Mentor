import { api } from "../api/client";

/** The learner's VRM file, fetched once from the local backend (kept outside VrmTutor so it stays lazily loaded). */
let cachedBuffer: Promise<ArrayBuffer> | null = null;
export function vrmBuffer(): Promise<ArrayBuffer> {
  cachedBuffer ??= api.avatarModelFile().catch((e) => { cachedBuffer = null; throw e; });
  return cachedBuffer;
}
export function resetVrmCache(): void {
  cachedBuffer = null;
}
