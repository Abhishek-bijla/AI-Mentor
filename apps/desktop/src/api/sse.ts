/** Incremental Server-Sent Events parser. Feed it decoded text chunks of any size. */
export interface SseEvent {
  event: string;
  data: string;
}

export class SseParser {
  private buffer = "";
  private eventName = "";
  private dataLines: string[] = [];

  /** Push a text chunk; returns every event completed by this chunk. */
  push(chunk: string): SseEvent[] {
    this.buffer += chunk;
    const out: SseEvent[] = [];
    // Normalise CRLF / CR line endings. Keep a trailing lone "\r" in the buffer
    // because the matching "\n" may arrive in the next chunk.
    let idx: number;
    for (;;) {
      const nl = this.buffer.search(/\r\n|\n|\r/);
      if (nl < 0) break;
      if (this.buffer[nl] === "\r" && nl === this.buffer.length - 1) break;
      idx = nl;
      const sepLen = this.buffer.startsWith("\r\n", idx) ? 2 : 1;
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + sepLen);
      const ev = this.processLine(line);
      if (ev) out.push(ev);
    }
    return out;
  }

  /** Call at end of stream: dispatches a final event not terminated by a blank line. */
  flush(): SseEvent[] {
    const out: SseEvent[] = [];
    if (this.buffer.length) {
      const ev = this.processLine(this.buffer.replace(/\r$/, ""));
      this.buffer = "";
      if (ev) out.push(ev);
    }
    const last = this.dispatch();
    if (last) out.push(last);
    return out;
  }

  private processLine(line: string): SseEvent | null {
    if (line === "") return this.dispatch();
    if (line.startsWith(":")) return null; // comment / keep-alive
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") this.eventName = value;
    else if (field === "data") this.dataLines.push(value);
    return null;
  }

  private dispatch(): SseEvent | null {
    if (this.dataLines.length === 0 && this.eventName === "") return null;
    const ev: SseEvent = { event: this.eventName || "message", data: this.dataLines.join("\n") };
    this.eventName = "";
    this.dataLines = [];
    return ev;
  }
}
