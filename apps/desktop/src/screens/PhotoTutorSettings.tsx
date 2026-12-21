import { useState, type MouseEvent } from "react";
import { errorText } from "../api/client";
import { ErrorBox } from "../components/Common";
import { readJpeg, savePortrait, usePortrait, usePortraitUrl, type Portrait } from "../lib/portrait";

function MouthPosition({ portrait, url, busy, save }: {
  portrait: Portrait;
  url: string;
  busy: boolean;
  save: (value: Portrait) => void;
}) {
  const [mouth, setMouth] = useState(portrait.mouth);
  const place = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0) return; // The sliders below provide keyboard placement.
    const bounds = event.currentTarget.getBoundingClientRect();
    const percent = (offset: number, size: number) => Math.max(1, Math.min(99, Math.round(100 * offset / size)));
    setMouth((previous) => ({
      ...previous,
      x: percent(event.clientX - bounds.left, bounds.width),
      y: percent(event.clientY - bounds.top, bounds.height),
    }));
  };
  return (
    <fieldset className="portrait-controls" disabled={busy}>
      <legend>Mouth position for lip movement</legend>
      <p className="muted">Click the center of the mouth, then adjust the width to cover the smile.</p>
      <button className="portrait-target" type="button" aria-label="Place mouth marker on the photo" onClick={place}>
        <img src={url} alt="" draggable={false} />
        <span aria-hidden="true" style={{ left: `${mouth.x}%`, top: `${mouth.y}%`, width: `${mouth.width}%` }} />
      </button>
      <div className="portrait-sliders">
        <label>Left to right <input type="range" min="1" max="99" value={mouth.x}
          onChange={(event) => setMouth({ ...mouth, x: Number(event.target.value) })} /></label>
        <label>Top to bottom <input type="range" min="1" max="99" value={mouth.y}
          onChange={(event) => setMouth({ ...mouth, y: Number(event.target.value) })} /></label>
        <label>Mouth width <input type="range" min="4" max="75" value={mouth.width}
          onChange={(event) => setMouth({ ...mouth, width: Number(event.target.value) })} /></label>
        <label>Mouth movement <input type="range" min="0" max="100" value={mouth.movement ?? 65}
          onChange={(event) => setMouth({ ...mouth, movement: Number(event.target.value) })} /></label>
      </div>
      <button type="button" onClick={() => save({ ...portrait, mouth })}>Save mouth position</button>
    </fieldset>
  );
}

export function PhotoTutorSettings() {
  const portrait = usePortrait();
  const url = usePortraitUrl(portrait?.image);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const update = async (getValue: () => Promise<Portrait | null>, nextMessage: string) => {
    setBusy(true);
    setError(null);
    setMessage("");
    try {
      await savePortrait(await getValue());
      setMessage(nextMessage);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="own-model portrait-settings" aria-labelledby="photo-tutor-heading">
      <h4 id="photo-tutor-heading">Photo tutor</h4>
      <p className="muted">Use a JPEG as your animated 2D tutor. The picture stays in this app profile on this laptop.</p>
      <label>
        {portrait ? "Replace JPEG" : "Choose a JPEG"}{" "}
        <input type="file" accept=".jpg,.jpeg,image/jpeg" disabled={busy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void update(() => readJpeg(file), "Photo ready. Set the mouth position below.");
          }} />
      </label>
      {portrait && url ? (
        <>
          <p className="portrait-filename">{portrait.name}</p>
          <div className="actions">
            <label className="portrait-toggle">
              <input type="checkbox" checked={portrait.enabled} disabled={busy}
                onChange={(event) => {
                  const enabled = event.target.checked;
                  void update(async () => ({ ...portrait, enabled }), enabled ? "Photo tutor enabled." : "Photo tutor paused.");
                }} />
              Use photo in tutor calls
            </label>
            <button type="button" disabled={busy} onClick={() => void update(async () => null, "Photo removed.")}>Remove photo</button>
          </div>
          <MouthPosition key={url} portrait={portrait} url={url} busy={busy}
            save={(value) => void update(async () => value, "Mouth position saved.")} />
        </>
      ) : null}
      {busy ? <p role="status">Saving photo settings…</p> : message ? <p role="status">{message}</p> : null}
      <ErrorBox error={error} />
    </section>
  );
}
