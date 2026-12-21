import { describe, expect, it, vi } from "vitest";
import { SseParser } from "../api/sse";
import { streamChat, type ChatHandlers } from "../api/client";

describe("SseParser", () => {
  it("parses a complete event", () => {
    const p = new SseParser();
    expect(p.push('event: token\ndata: {"text":"hi"}\n\n')).toEqual([{ event: "token", data: '{"text":"hi"}' }]);
  });

  it("reassembles events split across arbitrary chunk boundaries", () => {
    const raw = 'event: meta\ndata: {"request_id":"r1"}\n\nevent: token\ndata: {"text":"Hel"}\n\nevent: token\ndata: {"text":"lo"}\n\n';
    // Split at every possible single position, plus one-char-at-a-time.
    for (let cut = 1; cut < raw.length; cut++) {
      const p = new SseParser();
      const evs = [...p.push(raw.slice(0, cut)), ...p.push(raw.slice(cut)), ...p.flush()];
      expect(evs.map((e) => e.event)).toEqual(["meta", "token", "token"]);
      expect(evs[2].data).toBe('{"text":"lo"}');
    }
    const p = new SseParser();
    const evs = raw.split("").flatMap((c) => p.push(c));
    expect(evs).toHaveLength(3);
  });

  it("handles CRLF split between chunks, comments, and multi-line data", () => {
    const p = new SseParser();
    const evs = [
      ...p.push(": keep-alive\r"),
      ...p.push("\nevent: status\r\ndata: line1\r"),
      ...p.push("\ndata: line2\r\n\r"),
      ...p.push("\n"),
    ];
    expect(evs).toEqual([{ event: "status", data: "line1\nline2" }]);
  });

  it("flush dispatches an unterminated trailing event", () => {
    const p = new SseParser();
    expect(p.push('event: done\ndata: {"tokens":3}')).toEqual([]);
    expect(p.flush()).toEqual([{ event: "done", data: '{"tokens":3}' }]);
  });
});

function streamResponse(chunks: string[]): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

describe("streamChat", () => {
  it("dispatches typed events from a chunked body and sends the token", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      streamResponse([
        'event: meta\ndata: {"request_id":"abc","session_id":7,"queue_position":0,"cit',
        'ations":[]}\n\nevent: status\ndata: {"state":"generating"}\n\nevent: tok',
        'en\ndata: {"text":"Hi "}\n\nevent: token\ndata: {"text":"there"}\n',
        '\nevent: done\ndata: {"message_id":1,"tokens":2,"first_token_ms":50,"total_ms":90,"tokens_per_sec":22.2}\n\n',
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);
    const seen: string[] = [];
    let text = "";
    const h: ChatHandlers = {
      onMeta: (m) => seen.push(`meta:${m.request_id}:${m.session_id}`),
      onStatus: (s) => seen.push(`status:${s.state}`),
      onToken: (t) => (text += t.text),
      onDone: (d) => seen.push(`done:${d.tokens}`),
    };
    await streamChat({ message: "hello", role: "teacher", use_documents: false }, h, new AbortController().signal);
    expect(seen).toEqual(["meta:abc:7", "status:generating", "done:2"]);
    expect(text).toBe("Hi there");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/chat/stream");
    expect(new Headers(init.headers).get("Accept")).toBe("text/event-stream");
    expect(new Headers(init.headers).has("X-MentorOS-Token")).toBe(true);
    expect(JSON.parse(init.body)).toEqual({ message: "hello", role: "teacher", use_documents: false });
    vi.unstubAllGlobals();
  });

  it("delivers error events", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(streamResponse(['event: error\ndata: {"code":"model_oom","message":"Out of memory"}\n\n'])));
    const onError = vi.fn();
    await streamChat({ message: "x", role: "coach", use_documents: false }, { onError }, new AbortController().signal);
    expect(onError).toHaveBeenCalledWith({ code: "model_oom", message: "Out of memory" });
    vi.unstubAllGlobals();
  });
});
