import { useState } from "react";
import type { Settings } from "../api/contract";
import { errorText } from "../api/client";
import { speak, stop as stopVoice } from "../lib/voice";

export function ReadAloud({ text, settings }: { text: string; settings: Partial<Settings> | null | undefined }) {
  const [note, setNote] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const run = async () => {
    setNote(null);
    setSpeaking(true);
    try {
      const r = await speak(text, settings);
      if (r.detail) setNote(r.detail);
    } catch (e) {
      setNote(errorText(e));
    } finally {
      setSpeaking(false);
    }
  };
  return (
    <span className="read-aloud">
      {speaking ? (
        <button type="button" onClick={() => { stopVoice(); setSpeaking(false); }}>Stop reading</button>
      ) : (
        <button type="button" onClick={() => void run()}>Read aloud</button>
      )}
      {note ? <small className="muted" role="status"> {note}</small> : null}
    </span>
  );
}
