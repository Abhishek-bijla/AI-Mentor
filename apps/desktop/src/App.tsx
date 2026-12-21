import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Health } from "./api/contract";
import { api, errorText } from "./api/client";
import { Banners, StatusBar } from "./components/StatusBar";
import { ToastProvider } from "./components/Toast";
import { CompanionPanel, CompanionProvider, useCompanion } from "./components/Companion";
import { GameProvider, Hud } from "./components/Hud";
import { Learn } from "./screens/Learn";
import { Chat } from "./screens/Chat";
import { Reviews } from "./screens/Reviews";
import { Library } from "./screens/Library";
import { Progress } from "./screens/Progress";
import { Settings } from "./screens/Settings";
import { Visualize } from "./screens/Visualize";

export type Screen = "learn" | "chat" | "visualize" | "reviews" | "library" | "progress" | "settings";
const NAV: { id: Screen; label: string; icon: string }[] = [
  { id: "learn", label: "Learn", icon: "🌳" },
  { id: "chat", label: "Tutor chat", icon: "💬" },
  { id: "visualize", label: "Visualize", icon: "🎬" },
  { id: "reviews", label: "Reviews", icon: "🔁" },
  { id: "library", label: "Library", icon: "📚" },
  { id: "progress", label: "Progress", icon: "📈" },
  { id: "settings", label: "Settings", icon: "⚙" },
];
export const HEALTH_POLL_MS = 15000;

function initialScreen(): Screen {
  const h = typeof location !== "undefined" ? location.hash.replace("#", "") : "";
  return (NAV.some((n) => n.id === h) ? h : "learn") as Screen;
}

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

const COMPANION_SCREENS: Screen[] = ["learn", "chat", "visualize", "reviews"];

function Companion({ screen, onOpenChat }: { screen: Screen; onOpenChat: () => void }) {
  const { teachActive } = useCompanion();
  const show = COMPANION_SCREENS.includes(screen) || (screen === "library" && teachActive);
  return show ? <CompanionPanel onOpenChat={onOpenChat} compact={screen === "visualize"} /> : null;
}

export function App() {
  const [screen, setScreen] = useState<Screen>(initialScreen);
  const { health, error, checkedAt } = useHealth();
  const mainRef = useRef<HTMLElement>(null);
  const navRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const go = (s: Screen) => {
    setScreen(s);
    if (typeof history !== "undefined") history.replaceState(null, "", "#" + s);
    mainRef.current?.focus();
  };
  const onNavKey = (e: KeyboardEvent, i: number) => {
    let j = -1;
    if (e.key === "ArrowDown") j = (i + 1) % NAV.length;
    else if (e.key === "ArrowUp") j = (i - 1 + NAV.length) % NAV.length;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = NAV.length - 1;
    if (j >= 0) {
      e.preventDefault();
      navRefs.current[j]?.focus();
    }
  };

  return (
    <ToastProvider>
      <CompanionProvider>
      <GameProvider>
      <a href="#main" className="skip-link" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>Skip to content</a>
      <div className="app">
        <nav className="sidenav" aria-label="Main navigation">
          <div className="brand">MentorOS<small>offline tutor</small></div>
          <ul>
            {NAV.map((n, i) => (
              <li key={n.id}>
                <button
                  type="button"
                  ref={(el) => { navRefs.current[i] = el; }}
                  data-testid={`nav-${n.id}`}
                  aria-current={screen === n.id ? "page" : undefined}
                  className={screen === n.id ? "active" : ""}
                  onClick={() => go(n.id)}
                  onKeyDown={(e) => onNavKey(e, i)}
                >
                  <span aria-hidden="true">{n.icon}</span> {n.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="main-col">
          <Banners health={health} error={error} />
          <Hud onReviews={() => go("reviews")} />
          <main id="main" ref={mainRef} tabIndex={-1} aria-label={NAV.find((n) => n.id === screen)?.label}>
            {screen === "learn" && <Learn />}
            {screen === "chat" && <Chat />}
            {screen === "visualize" && <Visualize />}
            {screen === "reviews" && <Reviews />}
            {screen === "library" && <Library />}
            {screen === "progress" && <Progress />}
            {screen === "settings" && <Settings health={health} healthError={error} />}
          </main>
          <Companion screen={screen} onOpenChat={() => go("chat")} />
          <StatusBar health={health} error={error} checkedAt={checkedAt} />
        </div>
      </div>
      </GameProvider>
      </CompanionProvider>
    </ToastProvider>
  );
}
