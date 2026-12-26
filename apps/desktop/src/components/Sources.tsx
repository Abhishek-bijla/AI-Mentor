/** Citations, the passage reader and the original file. */
import { useEffect, useState } from "react";
import type { Citation, DocumentPageText } from "../api/contract";
import { api, errorText } from "../api/client";
import { Icon } from "./Icon";

export const pageLabel = (c: { page: number; printed?: string | null }) =>
  c.printed && c.printed !== String(c.page) ? `page ${c.printed} (page ${c.page} of the file)` : `page ${c.page}`;

export function PageReader({ documentId, page, highlight, onClose }: { documentId: string; page: number; highlight?: string; onClose?: () => void }) {
  const [at, setAt] = useState(page);
  const [data, setData] = useState<DocumentPageText | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setAt(page), [page, documentId]);
  useEffect(() => {
    let alive = true;
    setError(null);
    api.documentPage(documentId, at).then((d) => alive && setData(d)).catch((e) => { if (alive) { setData((x) => x); setError(errorText(e).replace(/ \[.*\]$/, "")); } });
    return () => { alive = false; };
  }, [documentId, at]);
  const original = async () => {
    // Open the tab first: browsers only allow it directly from the click.
    const tab = window.open("", "_blank");
    try {
      const url = URL.createObjectURL(await api.documentOriginal(documentId));
      if (tab) tab.location.href = `${url}#page=${at}`;
      window.setTimeout(() => URL.revokeObjectURL(url), 600_000);
    } catch (e) {
      tab?.close();
      setError(errorText(e));
    }
  };
  const needle = highlight?.replace(/\s+/g, " ").trim().slice(0, 60);
  return (
    <section className="reader" aria-label="Book page" data-testid="page-reader">
      <header>
        <div>
          <strong>{data?.title ?? "Opening the page"}</strong>
          <span className="muted">{data ? `${pageLabel({ page: at, printed: at === data.page ? data.printed : null })}${data.heading ? ` · ${data.heading}` : ""}` : ""}</span>
        </div>
        {onClose ? <button type="button" className="plain" onClick={onClose} aria-label="Close page"><Icon name="close" /></button> : null}
      </header>
      {data?.quality === "poor" ? <p className="notice"><Icon name="warn" /> The text on this page was read poorly. Check it against the original.</p> : null}
      {error ? <p className="notice" role="alert">{error}</p> : null}
      {data && !error ? (
        <div className="page-text" tabIndex={0}>
          {data.text.split(/\n{2,}/).map((p, i) => {
            const hit = needle && p.replace(/\s+/g, " ").includes(needle);
            return hit ? <p key={i}><mark>{p}</mark></p> : <p key={i}>{p}</p>;
          })}
        </div>
      ) : null}
      <footer>
        <button type="button" onClick={() => setAt((p) => p - 1)} disabled={at <= 1}>Previous page</button>
        <button type="button" onClick={() => setAt((p) => p + 1)} disabled={!data || at >= data.pages}>Next page</button>
        <button type="button" onClick={() => void original()}>Open original</button>
      </footer>
    </section>
  );
}

export function SourceList({ items, used, open, onOpen, pinned, onPin }: {
  items: Citation[]; used?: number[]; open?: string; onOpen: (c: Citation) => void; pinned?: string[]; onPin?: (id: string) => void;
}) {
  return (
    <ol className="source-list">
      {items.map((c, i) => (
        <li key={c.chunk_id} className={open === c.chunk_id ? "open" : ""}>
          <button type="button" className="source" disabled={c.available === false} onClick={() => onOpen(c)} data-testid="source">
            <span className="n">[{i + 1}]</span>
            <span><strong>{c.title}</strong> {pageLabel(c)}{c.edition ? `, ${c.edition}` : ""}
              <small>{c.available === false ? "This book was removed from your library." : c.heading ?? c.snippet.slice(0, 90)}</small>
              {used?.includes(i + 1) ? <small className="used">Cited in the answer</small> : null}
              {c.unreliable ? <small>Text on this page was read poorly</small> : null}
            </span>
          </button>
          {onPin && c.available !== false ? (
            <button type="button" className="plain" aria-pressed={pinned?.includes(c.chunk_id)} onClick={() => onPin(c.chunk_id)}
              aria-label={pinned?.includes(c.chunk_id) ? "Stop keeping this passage with the lesson" : "Keep this passage with the lesson"}><Icon name="pin" /></button>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
