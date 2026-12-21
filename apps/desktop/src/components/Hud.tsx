/** Shared progress (GET /api/progress) + the compact game HUD shown on every screen. */
import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { Progress } from "../api/contract";
import { api } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { useLevelUp } from "../lib/useLevelUp";

interface GameApi {
  progress: Progress | undefined;
  refresh: () => void;
}
const Ctx = createContext<GameApi>({ progress: undefined, refresh: () => {} });
export const useGame = () => useContext(Ctx);

export function GameProvider({ children }: { children: ReactNode }) {
  const p = useAsync(() => api.progress(), []);
  useLevelUp(p.data?.level);
  const value = useMemo(() => ({ progress: p.data, refresh: p.reload }), [p.data, p.reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function hudNumbers(p: Progress) {
  const span = Math.max(1, p.next_level_xp - p.level_floor_xp);
  const pct = Math.max(0, Math.min(100, Math.round(((p.xp_total - p.level_floor_xp) / span) * 100)));
  const questsDone = p.quests.filter((q) => q.done).length;
  return { pct, questsDone, questsTotal: p.quests.length };
}

export function Hud({ onReviews }: { onReviews?: () => void }) {
  const { progress: p } = useGame();
  if (!p) return <div className="hud hud-empty" data-testid="hud" aria-hidden="true" />;
  const { pct, questsDone, questsTotal } = hudNumbers(p);
  return (
    <div className="hud" data-testid="hud" role="region" aria-label="Your game stats">
      <span className="hud-level" aria-label={`Level ${p.level}`}>Lv {p.level}</span>
      <div className="hud-xp">
        <div
          className="hud-bar"
          role="progressbar"
          aria-label="XP to next level"
          aria-valuemin={p.level_floor_xp}
          aria-valuemax={p.next_level_xp}
          aria-valuenow={p.xp_total}
        >
          <div className="hud-bar-fill" style={{ width: pct + "%" }} />
        </div>
        <span className="hud-xp-text">{p.xp_total} / {p.next_level_xp} XP</span>
      </div>
      <span className="hud-chip" aria-label={`Quests done today: ${questsDone} of ${questsTotal}`}>🎯 Quests {questsDone}/{questsTotal}</span>
      <button type="button" className="hud-chip hud-bell" onClick={onReviews} aria-label={`Reviews due: ${p.reviews_due}. Open reviews`}>
        <span aria-hidden="true">🔔</span>
        {p.reviews_due > 0 ? <span className="hud-count">{p.reviews_due}</span> : <span className="hud-count zero">0</span>}
      </button>
    </div>
  );
}
