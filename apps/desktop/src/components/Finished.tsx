import { useState } from "react";
import { api, errorText } from "../api/client";
import { ReadAloud } from "./ReadAloud";
import { useToast } from "./Toast";

/** What can be done with a finished answer: hear it, copy it, keep it as a note. */
export function Finished({ title, text, settings }: { title: string; text: string; settings: Parameters<typeof ReadAloud>[0]["settings"] }) {
  const toast = useToast();
  const [saved, setSaved] = useState<"no" | "saving" | "yes">("no");
  const copy = () => navigator.clipboard.writeText(text).then(() => toast("Copied"), () => toast("Copying is blocked in this browser. Select the text instead.", "warning"));
  const save = async () => {
    setSaved("saving");
    try { await api.addNote({ title: title.slice(0, 120), body: text }); setSaved("yes"); toast("Saved in Notes and cards"); }
    catch (e) { setSaved("no"); toast(errorText(e), "error"); }
  };
  return (
    <div className="row result-actions">
      {settings?.tts_enabled ? <ReadAloud text={text} settings={settings} /> : null}
      <button type="button" onClick={() => void copy()}>Copy</button>
      <button type="button" disabled={saved !== "no"} onClick={() => void save()}>{saved === "yes" ? "Saved" : "Save as note"}</button>
    </div>
  );
}
