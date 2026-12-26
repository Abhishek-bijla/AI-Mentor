/** Turns a growing answer (streamed tokens) into speakable chunks, so the tutor can start talking after the first
 *  sentence instead of waiting for the whole reply. Pure and incremental. */

// Sentence end: . ! ? । followed by space/newline (optionally after a closing quote/bracket), or a blank line.
const BOUNDARY = /[.!?।](?:["'”’)\]]+)?(?=\s)|\n\s*\n/g;
const FIRST_MIN = 12; // a first chunk can be short: speak "Sure!" / "Haan, bilkul." right away
const SECOND_MIN = 24; // the second is made while the first plays, so it must be short too
const NEXT_MIN = 60; // later chunks gather a few sentences (fewer voice requests, smoother speech)
const FIRST_CLAUSE = 64;
const LONG_CLAUSE = 160; // a very long sentence may be split at a comma/semicolon instead

/** Text that is safe to speak: drops an unfinished ``` code fence (wait for it to close). */
function speakable(text: string): string {
  const fences = text.split("```").length - 1;
  return fences % 2 === 1 ? text.slice(0, text.lastIndexOf("```")) : text;
}

export class SpeechChunker {
  private consumed = 0;
  private count = 0;

  /** Give the full answer so far; returns any newly complete chunks to speak, in order. */
  push(fullText: string): string[] {
    const text = speakable(fullText);
    const out: string[] = [];
    for (;;) {
      const rest = text.slice(this.consumed);
      const min = this.count === 0 ? FIRST_MIN : this.count === 1 ? SECOND_MIN : NEXT_MIN;
      let cut = -1;
      BOUNDARY.lastIndex = 0;
      for (let m = BOUNDARY.exec(rest); m; m = BOUNDARY.exec(rest)) {
        const end = m.index + m[0].length;
        if (end >= min) { cut = end; break; }
      }
      const clauseLimit = this.count === 0 ? FIRST_CLAUSE : LONG_CLAUSE;
      if (cut < 0 && rest.length > clauseLimit) {
        const clause = Math.max(rest.lastIndexOf(", ", clauseLimit), rest.lastIndexOf("; ", clauseLimit));
        if (clause >= FIRST_MIN) cut = clause + 1;
      }
      if (cut < 0) break;
      const chunk = rest.slice(0, cut).trim();
      this.consumed += cut;
      if (chunk) { out.push(chunk); this.count++; }
    }
    return out;
  }

  /** The answer is complete: whatever is left (including a closed code block's surrounding text). */
  flush(fullText: string): string[] {
    const rest = fullText.slice(this.consumed).trim();
    this.consumed = fullText.length;
    if (!rest) return [];
    this.count++;
    return [rest];
  }
}

export interface TurnTimings {
  /** Silence the recorder waits to be sure you finished (fixed by the voice-activity detector). */
  endOfSpeechMs: number;
  transcribeMs: number;
  /** From transcript ready to the tutor's first word (queue + model load + prompt processing). */
  firstTokenMs: number | null;
  /** From the first finished sentence to its audio starting (speech synthesis). */
  voiceMs: number | null;
  /** From the end of your speech to hearing the tutor. */
  totalMs: number | null;
  at: number;
}

/** "Heard 1.4 s · first word 6.2 s · voice 0.9 s · you waited 8.6 s" */
export function formatTimings(t: TurnTimings): string {
  const s = (ms: number | null) => (ms == null ? "—" : `${(ms / 1000).toFixed(1)} s`);
  return `Transcribe ${s(t.transcribeMs)} · first word ${s(t.firstTokenMs)} · voice ${s(t.voiceMs)} · you waited ${s(t.totalMs)}`;
}
