import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Health } from "./api/contract";
import { api, errorText } from "./api/client";
import { useAsync } from "./lib/useAsync";
import { Banners, LocalStatus, StatusBar } from "./components/StatusBar";
import { ToastProvider } from "./components/Toast";
import { CompanionPanel, CompanionProvider, useCompanion } from "./components/Companion";
import { GameProvider, Hud } from "./components/Hud";
import { Icon, type IconName } from "./components/Icon";
import { Palette, type Command } from "./components/Palette";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Skeleton } from "./components/Common";
import { loadFlags, useFlag } from "./lib/useFlags";
import { ReadingBar } from "./components/ReadingBar";
import { FocusChip, FocusEnds } from "./components/FocusChip";
import { TOOLS } from "./lib/toolList";
import { Home } from "./screens/Home";

// Each screen is its own file, fetched when it is first needed or when the pointer reaches its menu entry.
const load = {
  lesson: () => import("./screens/Workspace"),
  practice: () => import("./screens/Practice"),
  exam: () => import("./screens/Exam"),
  notes: () => import("./screens/Notes"),
  plan: () => import("./screens/Plan"),
  skills: () => import("./screens/Learn"),
  tools: () => import("./screens/Tools"),
  chat: () => import("./screens/Chat"),
  library: () => import("./screens/Library"),
  progress: () => import("./screens/Progress"),
  settings: () => import("./screens/Settings"),
  visualize: () => import("./screens/Visualize"),
};
const Workspace = lazy(() => load.lesson().then((m) => ({ default: m.Workspace })));
const Practice = lazy(() => load.practice().then((m) => ({ default: m.Practice })));
const Exam = lazy(() => load.exam().then((m) => ({ default: m.Exam })));
const Notes = lazy(() => load.notes().then((m) => ({ default: m.Notes })));
const Plan = lazy(() => load.plan().then((m) => ({ default: m.Plan })));
const Learn = lazy(() => load.skills().then((m) => ({ default: m.Learn })));
const Tools = lazy(() => load.tools().then((m) => ({ default: m.Tools })));
const Chat = lazy(() => load.chat().then((m) => ({ default: m.Chat })));
const Library = lazy(() => load.library().then((m) => ({ default: m.Library })));
const Progress = lazy(() => load.progress().then((m) => ({ default: m.Progress })));
const Settings = lazy(() => load.settings().then((m) => ({ default: m.Settings })));
const Visualize = lazy(() => load.visualize().then((m) => ({ default: m.Visualize })));

export type Screen = "home" | "lesson" | "library" | "practice" | "progress" | "tools" | "chat" | "notes" | "plan" | "exam" | "skills" | "visualize" | "settings";
export interface Place { screen: Screen; lesson?: string; book?: string; chapters?: boolean; tool?: string; question?: string }
export type Go = (to: Place) => void;

const FLAG: Partial<Record<Screen, string>> = { plan: "study_plan", exam: "timed_exams" };
const MAIN: { id: Screen; label: string; icon: IconName }[] = [
  { id: "home", label: "Learn", icon: "learn" },
  { id: "library", label: "Library", icon: "library" },
  { id: "practice", label: "Practice", icon: "practice" },
  { id: "tools", label: "Tools", icon: "tools" },
  { id: "progress", label: "Progress", icon: "progress" },
];
const MORE: { id: Screen; label: string; icon: IconName }[] = [
  { id: "chat", label: "Tutor chat", icon: "chat" },
  { id: "notes", label: "Notes and cards", icon: "notes" },
  { id: "plan", label: "Study plan", icon: "check" },
  { id: "skills", label: "Python track", icon: "skills" },
  { id: "visualize", label: "Visualize", icon: "visualize" },
  { id: "settings", label: "Settings", icon: "settings" },
];
const ALL = [...MAIN, ...MORE];
export const HEALTH_POLL_MS = 15000;

export function readPlace(hash: string): Place {
  const [head, ...rest] = hash.replace(/^#/, "").split("/");
  let id = "";
  try { id = decodeURIComponent(rest.join("/")); } catch { /* a damaged link opens its main screen */ }
  if (head === "lesson" && id) return { screen: "lesson", lesson: id };
  if (head === "library" && id.endsWith("/chapters")) return { screen: "library", book: id.slice(0, -9), chapters: true };
  if (head === "library" && id) return { screen: "library", book: id };
  if (head === "tools" && TOOLS.some((t) => t.id === id)) return { screen: "tools", tool: id };
  if (head === "exam") return { screen: "exam" };
  if (head === "reviews") return { screen: "practice" }; // links saved by earlier versions
  return { screen: ALL.some((n) => n.id === head) ? (head as Screen) : "home" };
}
const toHash = (p: Place) => "#" + p.screen + (p.lesson ? "/" + encodeURIComponent(p.lesson) : p.book ? "/" + encodeURIComponent(p.book) + (p.chapters ? "/chapters" : "") : p.tool ? "/" + p.tool : "");

function useHealth() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const check = useCallback(async () => {
    try {
      setHealth(await api.health());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setCheckedAt(new Date());
    }
  }, []);
  useEffect(() => {
    void check();
    const t = window.setInterval(() => void check(), HEALTH_POLL_MS);
    return () => window.clearInterval(t);
  }, [check]);
  return { health, error, checkedAt };
}

function Companion({ screen, onOpenChat }: { screen: Screen; onOpenChat: () => void }) {
  const { teachActive } = useCompanion();
  return screen === "skills" || (screen === "library" && teachActive) ? <CompanionPanel onOpenChat={onOpenChat} compact={false} /> : null;
}

const preload = (s: Screen) => { if (s in load) load[s as keyof typeof load]().catch(() => { /* shown if the screen is opened */ }); };
const saved = (k: string) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };
const save = (k: string, v: boolean) => { try { localStorage.setItem(k, v ? "1" : "0"); } catch { /* not remembered */ } };

export function App() {
  const [place, setPlace] = useState<Place>(() => readPlace(typeof location === "undefined" ? "" : location.hash));
  const [slim, setSlim] = useState(() => saved("mentoros.rail"));
  const [focus, setFocus] = useState(false);
  const [palette, setPalette] = useState(false);
  const { health, error, checkedAt } = useHealth();
  const mainRef = useRef<HTMLElement>(null);
  const lessons = useAsync(() => api.lessons(), []); // ready before the palette opens, so typing and Enter works at once
  const books = useAsync(() => (palette ? api.documents() : Promise.resolve([])), [palette]);
  const planOn = useFlag("study_plan");
  const examsOn = useFlag("timed_exams");
  const off = (s: Screen) => (FLAG[s] === "study_plan" && !planOn) || (FLAG[s] === "timed_exams" && !examsOn);
  const screen: Screen = off(place.screen) ? "home" : place.screen;
  useEffect(() => { void loadFlags(); }, []);

  // Where each page was scrolled to, so Back returns to the same spot. A new page starts at the top.
  const scrolled = useRef(new Map<string, number>());
  const target = useRef(0);
  const here = useRef(toHash(place));
  const leave = useCallback((to: Place, restore: boolean) => {
    scrolled.current.set(here.current, mainRef.current?.scrollTop ?? 0);
    here.current = toHash(to);
    target.current = restore ? scrolled.current.get(here.current) ?? 0 : 0;
    setPlace(to);
  }, []);
  const go = useCallback<Go>((to) => {
    const hash = toHash(to);
    if (here.current !== hash) leave(to, false);
    else setPlace(to);
    if (location.hash !== hash) history.pushState(null, "", hash);
    mainRef.current?.focus();
  }, [leave]);
  useEffect(() => {
    const back = () => leave(readPlace(location.hash), true);
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [leave]);
  const spot = toHash(place);
  useLayoutEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    const want = target.current;
    main.scrollTop = want;
    if (!want || typeof ResizeObserver === "undefined") return;
    // The page may still be loading: follow it as it grows, until it is tall enough, two seconds pass, or the learner scrolls.
    const stop = () => { grow.disconnect(); seen.disconnect(); window.clearTimeout(timer); main.removeEventListener("wheel", stop); main.removeEventListener("keydown", stop); };
    const grow = new ResizeObserver(() => { main.scrollTop = want; if (main.scrollTop >= want - 1) stop(); });
    const watch = () => { for (const c of main.children) { grow.observe(c); for (const d of c.children) grow.observe(d); } };
    const seen = new MutationObserver(watch);
    seen.observe(main, { childList: true, subtree: true });
    const timer = window.setTimeout(stop, 2000);
    main.addEventListener("wheel", stop, { passive: true });
    main.addEventListener("keydown", stop);
    watch();
    return stop;
  }, [spot]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((v) => !v); }
      else if (mod && e.key === ".") { e.preventDefault(); setFocus((v) => !v); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const toggleRail = useCallback(() => setSlim((v) => { save("mentoros.rail", !v); return !v; }), []);

  const commands = useMemo<Command[]>(() => [
    ...(lessons.data ?? []).map((l) => ({ id: "l-" + l.id, label: l.title, hint: l.concept, icon: "learn" as const, run: () => go({ screen: "lesson", lesson: l.id }) })),
    ...ALL.filter((n) => !off(n.id)).map((n) => ({ id: "s-" + n.id, label: n.label, hint: "Go to", icon: n.icon, run: () => go({ screen: n.id }) })),
    ...TOOLS.map((t) => ({ id: "t-" + t.id, label: t.name, hint: "Tool", icon: t.icon, run: () => go({ screen: "tools", tool: t.id }) })),
    { id: "focus", label: focus ? "Leave focus mode" : "Focus mode", hint: "Ctrl + .", icon: "focus", run: () => setFocus((v) => !v) },
    { id: "rail", label: slim ? "Show menu labels" : "Collapse menu", icon: "rail", run: toggleRail },
    ...(books.data ?? []).map((b) => ({ id: "b-" + b.id, label: b.title, hint: "Book", icon: "library" as const, run: () => go({ screen: "library", book: b.id }) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [lessons.data, books.data, focus, slim, go, toggleRail, planOn, examsOn]);

  const active = screen === "lesson" ? "home" : screen === "exam" ? "practice" : screen;
  const link = (n: { id: Screen; label: string; icon: IconName }) => (
    <li key={n.id}>
      <button type="button" data-testid={`nav-${n.id}`} aria-current={active === n.id ? "page" : undefined} title={slim ? n.label : undefined} onPointerEnter={() => preload(n.id)} onFocus={() => preload(n.id)} onClick={() => go({ screen: n.id })}>
        <Icon name={n.icon} /> <span className="nav-label">{n.label}</span>
      </button>
    </li>
  );
  const question = place.question;
  const used = useCallback(() => setPlace((p) => ({ ...p, question: undefined })), []);
  const label = screen === "lesson" ? "Lesson" : screen === "exam" ? "Timed exam" : ALL.find((n) => n.id === screen)?.label;

  return (
    <ToastProvider>
      <CompanionProvider>
      <GameProvider>
      <a href="#main" className="skip-link" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>Skip to content</a>
      <div className={["app", slim && "slim", focus && "focused", screen === "lesson" && "in-lesson"].filter(Boolean).join(" ")}>
        {focus ? null : (
          <nav className="rail" aria-label="Main navigation">
            <div className="rail-top">
              <span className="brand"><span className="mark" aria-hidden="true"><Icon name="learn" /></span><span className="brand-name">MentorOS</span></span>
              <button type="button" className="plain rail-toggle" onClick={toggleRail} aria-label={slim ? "Show menu labels" : "Collapse menu"} aria-expanded={!slim}><Icon name="rail" /></button>
            </div>
            <ul>{MAIN.map(link)}</ul>
            <ul className="more">
              {MORE.filter((n) => !off(n.id)).map(link)}
              <li><button type="button" onClick={() => setPalette(true)} data-testid="open-palette" title="Ctrl + K"><Icon name="search" /> <span className="nav-label">Find <kbd>Ctrl K</kbd></span></button></li>
            </ul>
            <FocusChip hidden={place.tool === "focus"} onOpen={() => go({ screen: "tools", tool: "focus" })} />
            <LocalStatus health={health} error={error} />
          </nav>
        )}
        <div className="main-col">
          <Banners health={health} error={error} />
          {screen === "skills" ? <Hud onReviews={() => go({ screen: "practice" })} /> : null}
          <main id="main" ref={mainRef} tabIndex={-1} aria-label={label}>
            <ErrorBoundary key={screen + (place.lesson ?? place.tool ?? "")}><Suspense fallback={<div className="page"><Skeleton lines={6} label="Opening" /></div>}><div className="screen-in">
            {screen === "home" && <Home go={go} />}
            {screen === "lesson" && place.lesson && <Workspace key={place.lesson} lessonId={place.lesson} question={question} onQuestionUsed={used} onLibrary={() => go({ screen: "library" })} />}
            {screen === "library" && <Library openBook={place.book} openChapters={place.chapters} />}
            {screen === "tools" && <Tools go={go} tool={place.tool} />}
            {screen === "practice" && <Practice go={go} />}
            {screen === "exam" && <Exam go={go} />}
            {screen === "notes" && <Notes />}
            {screen === "plan" && <Plan go={go} />}
            {screen === "progress" && <Progress onAsk={(q) => go({ screen: "chat", question: q })} onChapters={(book) => go({ screen: "library", book, chapters: true })} />}
            {screen === "chat" && <Chat question={question} onQuestionUsed={used} onLesson={(lesson) => go({ screen: "lesson", lesson })} />}
            {screen === "skills" && <Learn />}
            {screen === "visualize" && <Visualize />}
            {screen === "settings" && <><Settings health={health} healthError={error} /><StatusBar health={health} error={error} checkedAt={checkedAt} /></>}
            </div></Suspense></ErrorBoundary>
          </main>
          <ReadingBar />
          <Companion screen={screen} onOpenChat={() => go({ screen: "chat" })} />
          {focus ? <button type="button" className="leave-focus" onClick={() => setFocus(false)}>Leave focus mode</button> : null}
        </div>
      </div>
      <FocusEnds />
      {palette ? <Palette commands={commands} onClose={() => setPalette(false)} /> : null}
      </GameProvider>
      </CompanionProvider>
    </ToastProvider>
  );
}
