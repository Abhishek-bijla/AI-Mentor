import { useEffect } from "react";
import { markReading } from "../lib/readAlong";
import { pauseReading, READ_SPEEDS, resumeReading, setReadSpeed, stop, useReading } from "../lib/voice";
import { Icon } from "./Icon";

/** Controls for read-aloud, on every screen: what is being read, pause, speed and stop. Hidden during a call, which has its own. */
export function ReadingBar() {
  const r = useReading();
  const shown = r.text && !r.call ? r.text : "";
  useEffect(() => { markReading(shown); }, [shown]);
  if (!shown) return null;
  return (
    <div className="reading-bar" role="region" aria-label="Reading aloud" data-testid="reading-bar">
      <button type="button" className="play" aria-label={r.paused ? "Continue reading" : "Pause reading"} onClick={r.paused ? resumeReading : pauseReading}><Icon name={r.paused ? "play" : "pause"} /></button>
      <p title={shown}>{shown}</p>
      <label><span className="sr-only">Reading speed</span>
        <select value={r.speed} onChange={(e) => setReadSpeed(Number(e.target.value))} data-testid="read-speed">{READ_SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}</select></label>
      <button type="button" aria-label="Stop reading aloud" onClick={stop}><Icon name="stop" /></button>
    </div>
  );
}
