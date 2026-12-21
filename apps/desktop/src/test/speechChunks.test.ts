import { describe, expect, it } from "vitest";
import { formatTimings, SpeechChunker } from "../lib/speechChunks";

/** Feed text token by token, like the chat stream does. */
function stream(text: string, step = 3) {
  const c = new SpeechChunker();
  const out: { at: number; chunk: string }[] = [];
  for (let i = step; i < text.length + step; i += step) {
    for (const chunk of c.push(text.slice(0, i))) out.push({ at: i, chunk });
  }
  for (const chunk of c.flush(text)) out.push({ at: text.length, chunk });
  return out;
}

describe("speaking while the answer streams", () => {
  it("voices the first sentence long before the answer ends", () => {
    const answer = "Sure! A loop repeats a block of code. For example, for i in range(3) prints three times. That's it.";
    const out = stream(answer);
    expect(out[0].chunk).toBe("Sure! A loop repeats a block of code.");
    expect(out[0].at).toBeLessThan(answer.length / 2);
    expect(out.map((o) => o.chunk).join(" ")).toBe(answer); // nothing lost or repeated
  });
  it("handles Hindi danda sentence ends", () => {
    const out = stream("देखो, loop एक काम को बार-बार दोहराता है। फिर रुकता है।");
    expect(out[0].chunk).toBe("देखो, loop एक काम को बार-बार दोहराता है।");
  });
  it("waits for a code block to close before speaking past it", () => {
    const c = new SpeechChunker();
    expect(c.push("Here is code:\n```python\nprint(1). x = 2. ")).toEqual([]);
    const done = c.push("Here is code:\n```python\nprint(1). x = 2.\n```\nThat prints one. ");
    expect(done.join(" ")).toContain("```");
  });
  it("splits a very long sentence at a comma", () => {
    const long = "When you write a function in Python, " + "you give it a name and some parameters, ".repeat(4) + "and";
    const chunker = new SpeechChunker();
    const clauses = chunker.push(long);
    expect(clauses.length).toBeGreaterThan(0);
    expect(clauses.every((clause) => clause.endsWith(","))).toBe(true);
    expect([...clauses, ...chunker.flush(long)].join(" ")).toBe(long);
  });
  it("voices a complete opening clause without waiting for the sentence", () => {
    const answer = "When you add a value to a Python list, the list keeps that value at the end so you can retrieve it later.";
    const out = stream(answer);
    expect(out[0].chunk).toBe("When you add a value to a Python list,");
    expect(out[0].at).toBeLessThan(answer.length);
    expect(out.map(({ chunk }) => chunk).join(" ")).toBe(answer);
  });
  it("formats the timing line", () => {
    expect(formatTimings({ endOfSpeechMs: 760, transcribeMs: 1400, firstTokenMs: 6200, voiceMs: 900, totalMs: 9300, at: 0 }))
      .toBe("Transcribe 1.4 s · first word 6.2 s · voice 0.9 s · you waited 9.3 s");
    expect(formatTimings({ endOfSpeechMs: 760, transcribeMs: 1000, firstTokenMs: null, voiceMs: null, totalMs: null, at: 0 }))
      .toContain("first word —");
  });
});
