/** Editable notes, and flashcards that can be made from them. */
import { useEffect, useRef, useState } from "react";
import type { Flashcard, Note, NoteTitle } from "../api/contract";
import { api, errorText } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { fmtDay } from "../lib/format";
import { useDebounced } from "../lib/useDebounced";
import { useMore } from "../lib/useMore";
import { ErrorBox, Skeleton } from "../components/Common";
import { Icon } from "../components/Icon";
import { TextField } from "../components/TextField";
import { useToast } from "../components/Toast";

const PAGE = 50;
const needed = (what: string) => (v: string) => (v.trim() ? null : `Write ${what} first.`);

/** Lines the "Make flashcards" button can use, read the same way the server reads them. */
const cardLines = (body: string) => body.split("\n").filter((l) => {
  const line = l.trim().replace(/^[-*• ]+/, ""), at = line.indexOf("::");
  return at > 0 && line.slice(0, at).trim() && line.slice(at + 2).trim();
}).length;

function Editor({ note, saving, onSaved, onDelete }: { note: Note; saving: { current: Promise<void> }; onSaved: (n: Note) => void; onDelete: (title: string) => void }) {
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  const [state, setState] = useState("Saved");
  const [made, setMade] = useState<string | null>(null);
  const base = useRef(note.updated_at);
  const latest = useRef({ title: note.title, body: note.body });
  const clean = useRef({ title: note.title, body: note.body });
  const queue = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef(0);
  const alive = useRef(true);
  const save = () => {
    window.clearTimeout(timer.current);
    queue.current = queue.current.then(async () => {
      const now = latest.current;
      if (now.title === clean.current.title && now.body === clean.current.body) return;
      try {
        const n = await api.saveNote(note.id, { ...now, base: base.current });
        base.current = n.updated_at;
        clean.current = now;
        if (alive.current) setState("Saved");
        onSaved(n);
      } catch (e) {
        if (alive.current) setState("Not saved. " + errorText(e));
      }
    });
    saving.current = queue.current; // opening a note waits for this, so it never shows text from before the last save
    return queue.current;
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    alive.current = true;
    const bye = () => void saveRef.current();
    window.addEventListener("pagehide", bye);
    return () => { alive.current = false; window.removeEventListener("pagehide", bye); bye(); };
  }, []);
  const change = (t: string, b: string) => {
    setTitle(t); setBody(b); setState("Saving"); setMade(null);
    latest.current = { title: t, body: b };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void saveRef.current(), 600);
  };
  const cards = async () => {
    await save();
    const { made: k } = await api.cardsFromNote(note.id);
    setMade(k ? `${k} new ${k === 1 ? "card" : "cards"} added.` : "No new cards. Write lines as question :: answer.");
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([`# ${title}\n\n${body}\n`], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "note"}.md`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const words = body.trim() ? body.trim().split(/\s+/).length : 0;
  const ready = cardLines(body);
  return (
    <section aria-label="Note" className="note panel">
      <input aria-label="Title" className="note-title" data-testid="note-title" value={title} maxLength={200} onChange={(e) => change(e.target.value, body)} />
      <textarea aria-label="Note text" data-testid="note-body" value={body} maxLength={100000} onChange={(e) => change(title, e.target.value)} placeholder="Write here. A line such as  Base case :: stops the recursion  can become a flashcard." />
      <p className="muted note-facts tab-nums">
        <span>{words.toLocaleString()} {words === 1 ? "word" : "words"}</span>
        <span>{ready ? `${ready} ${ready === 1 ? "line" : "lines"} written as question :: answer` : "No question :: answer lines"}</span>
        <span>Started {fmtDay(note.created_at)}</span>
        {note.lesson_id ? <span>Saved from a lesson</span> : null}
      </p>
      <div className="row">
        <span className="muted" role="status" data-testid="note-state">{state}</span>
        <button type="button" onClick={() => void cards()} data-testid="note-cards">Make flashcards</button>
        <button type="button" onClick={download}>Save as Markdown</button>
        <button type="button" className="text" data-testid="note-delete" onClick={() => void save().then(() => onDelete(title))}>Delete</button>
      </div>
      {made ? <p className="notice good" role="status">{made}</p> : null}
    </section>
  );
}

function Cards() {
  const cards = useAsync(() => api.cards(), []);
  const [shown, setShown] = useState(false);
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [error, setError] = useState<string | null>(null);
  const due = cards.data?.filter((c) => c.due) ?? [];
  const card = due[0];
  const toast = useToast();
  const list = useMore(cards.data);
  /** Take the card off the screen now. If the server refuses, it comes back with the reason. */
  const quick = (p: Promise<unknown>, change: (l: Flashcard[]) => Flashcard[]) => {
    setError(null);
    setShown(false);
    cards.setData((l) => (l ? change(l) : l));
    return p.then(() => cards.reload()).catch((e) => { toast("Not saved. " + errorText(e), "error"); cards.reload(); });
  };
  const review = (id: number, good: boolean) => void quick(api.reviewCard(id, good), (l) => l.map((c) => (c.id === id ? { ...c, due: false } : c)));
  const remove = (id: number) => {
    const gone = api.deleteCard(id);
    void quick(gone, (l) => l.filter((c) => c.id !== id));
    void gone.then(() => toast("Card deleted.", "default", { label: "Undo", run: () => void api.restoreCard(id).then(cards.reload).catch((e) => toast(errorText(e), "error")) })).catch(() => {});
  };
  const run = (p: Promise<unknown>) => { setError(null); void p.then(() => { setShown(false); cards.reload(); }).catch((e) => setError(errorText(e))); };
  return (
    <>
      <ErrorBox error={error ?? cards.error} retry={cards.error ? cards.reload : undefined} />
      {!cards.data && !cards.error ? <Skeleton lines={4} /> : null}
      {cards.data?.length ? (
        <dl className="facts">
          <div><dt>{cards.data.length === 1 ? "card" : "cards"}</dt><dd>{cards.data.length}</dd></div>
          <div><dt>to review now</dt><dd>{due.length}</dd></div>
          <div className="earned"><dt>reviews done</dt><dd>{cards.data.reduce((n, c) => n + c.reviews, 0)}</dd></div>
        </dl>
      ) : null}
      <div className="today">
      {card ? (
        <section className="flash" aria-label="Flashcard" data-testid="flashcard">
          <p className="muted">{due.length} due</p>
          <p className="flash-front">{card.front}</p>
          {shown ? <><p className="flash-back" data-testid="card-back">{card.back}</p><div className="row"><button type="button" className="primary" onClick={() => review(card.id, true)}>I knew it</button><button type="button" onClick={() => review(card.id, false)}>Show again soon</button></div></>
            : <button type="button" className="primary" onClick={() => setShown(true)}>Show answer</button>}
        </section>
      ) : cards.data ? (
        <section className="panel empty-state" aria-label="Flashcards">
          <span className="tile" data-group="Exams and memory"><Icon name="cards" /></span>
          <h2>{cards.data.length ? "You're up to date" : "No cards yet"}</h2>
          <p className="muted">No cards are due{cards.data.length ? `. Next: ${fmtDay(cards.data[0].due_at)}` : ". Add one here, or make them from a note"}.</p>
        </section>
      ) : <span />}
      <form className="card-form panel" onSubmit={(e) => { e.preventDefault(); run(api.addCard(front, back).then(() => { setFront(""); setBack(""); })); }}>
        <h2>Add a card</h2>
        <TextField label="Question" value={front} maxLength={1000} onChange={setFront} check={needed("a question")} data-testid="card-front" />
        <TextField label="Answer" value={back} maxLength={4000} onChange={setBack} check={needed("the answer")} data-testid="card-answer" />
        <button type="submit" disabled={!front.trim() || !back.trim()}>Add</button>
      </form>
      </div>
      {cards.data?.length ? <section className="panel" aria-label="All cards"><h2>All cards</h2><ul className="lines long">{list.shown.map((c) => (
        <li key={c.id} className="book"><div><strong>{c.front}</strong><p className="muted">{c.back}</p><small className="muted">{c.due ? "Due now" : `Next ${fmtDay(c.due_at)}`} · {c.reviews ? `reviewed ${c.reviews} ${c.reviews === 1 ? "time" : "times"}` : "not reviewed yet"}</small></div><button type="button" className="text" aria-label={`Delete card: ${c.front}`} onClick={() => remove(c.id)}>Delete</button></li>
      ))}</ul>{list.rest ? <button type="button" onClick={list.more}>Show more ({list.rest} left)</button> : null}</section> : null}
      <p className="muted">You mark cards yourself, so they help you remember but don't count as evidence in Progress.</p>
    </>
  );
}

export function Notes() {
  const [tab, setTab] = useState<"notes" | "cards">("notes");
  const [q, setQ] = useState("");
  const find = useDebounced(q.trim());
  const [list, setList] = useState<NoteTitle[] | null>(null);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const toast = useToast();
  const reload = () => setTick((t) => t + 1);
  useEffect(() => {
    let alive = true;
    void saving.current.then(() => api.noteTitles(PAGE, 0, find)).then((l) => { if (alive) { setList(l); setMore(l.length === PAGE); setError(null); } }).catch((e) => alive && setError(errorText(e)));
    return () => { alive = false; };
  }, [find, tick]);
  const showMore = () => void api.noteTitles(PAGE, list!.length, find).then((l) => {
    setList((old) => [...old!, ...l.filter((n) => !old!.some((o) => o.id === n.id))]);
    setMore(l.length === PAGE);
  }).catch((e) => setError(errorText(e)));
  const id = open ?? list?.[0]?.id ?? null;
  useEffect(() => {
    if (id == null || tab !== "notes") { setNote(null); return; }
    let alive = true;
    setNote((n) => (n?.id === id ? n : null));
    void saving.current.then(() => api.note(id)).then((n) => alive && setNote((old) => (old?.id === id ? old : n))).catch((e) => alive && setError(errorText(e)));
    return () => { alive = false; };
  }, [id, tab, tick]);
  const add = async () => {
    try {
      const n = await api.addNote({ title: "", body: "" });
      setQ("");
      setList((l) => [n, ...(l ?? [])]);
      setNote(n);
      setOpen(n.id);
    } catch (e) { setError(errorText(e)); }
  };
  const remove = (gone: number, title: string) => {
    setList((l) => l?.filter((n) => n.id !== gone) ?? l); // at once; it comes back if the server refuses
    setOpen(null);
    setNote(null);
    api.deleteNote(gone).then(() => toast(`Deleted “${title}”.`, "default", { label: "Undo", run: () => {
      void api.restoreNote(gone).then((n) => { setNote(n); setOpen(n.id); reload(); }).catch((e) => toast(errorText(e), "error"));
    } })).catch((e) => { toast("Not deleted. " + errorText(e), "error"); setOpen(gone); reload(); });
  };
  const saved = (n: Note) => {
    setList((l) => l?.map((x) => (x.id === n.id ? { ...x, title: n.title, updated_at: n.updated_at } : x)) ?? l);
    setNote((x) => (x?.id === n.id ? n : x));
  };
  return (
    <div className="page wide" data-testid="notes">
      <header className="screen-head">
        <span className="tile"><Icon name="notes" /></span>
        <div><h1>Notes and cards</h1><p className="muted">Notes save as you type. Lines written as question :: answer can become flashcards.</p></div>
        {tab === "notes" ? <button type="button" className="primary" onClick={() => void add()} data-testid="new-note">New note</button> : null}</header>
      <div className="segments" role="group" aria-label="Show">
        <button type="button" aria-pressed={tab === "notes"} onClick={() => { setTab("notes"); reload(); }}>Notes</button>
        <button type="button" aria-pressed={tab === "cards"} onClick={() => setTab("cards")} data-testid="cards-tab">Flashcards</button>
      </div>
      <ErrorBox error={error} retry={reload} />
      {tab === "cards" ? <Cards /> : !list ? (error ? null : <Skeleton lines={5} />) : !list.length && !q ? (
        <section className="panel empty-state" aria-label="Start your notes">
          <span className="tile"><Icon name="notes" /></span>
          <h2>No notes yet</h2>
          <p className="muted">Write one, or save an answer from a lesson as a note.</p>
          <p className="muted">Tip: a line such as <strong>Base case :: stops the recursion</strong> can become a flashcard.</p>
          <button type="button" onClick={() => void add()}>Write a note</button>
        </section>
      ) : (
        <div className="note-split">
          <div className="panel note-list">
            <input type="search" className="note-find" aria-label="Find a note" placeholder="Find a note" value={q} onChange={(e) => setQ(e.target.value)} data-testid="note-find" />
            {list.length ? null : <p className="muted">No note contains “{find}”.</p>}
            <ul className="lines long">{list.map((n) => <li key={n.id}><button type="button" className="line" aria-current={n.id === id || undefined} onClick={() => setOpen(n.id)}><span>{n.title}<small>Edited {fmtDay(n.updated_at)}{n.lesson_id ? " · from a lesson" : ""}</small></span></button></li>)}</ul>
            {more ? <button type="button" onClick={showMore}>Show more</button> : null}
          </div>
          {note ? <Editor key={note.id} note={note} saving={saving} onSaved={saved} onDelete={(title) => remove(note.id, title)} /> : id != null ? <Skeleton lines={5} /> : null}
        </div>
      )}
    </div>
  );
}
