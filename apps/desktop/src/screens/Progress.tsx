import type { Progress as ProgressT, SpeedStat } from "../api/contract";
import { api } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { xpBar } from "../lib/xp";
import { ErrorBox, Spinner } from "../components/Common";
import { SkillTree } from "../components/SkillTree";
import { fmtDate, fmtMs, pct } from "../lib/format";

export function XpBarView({ p }: { p: Pick<ProgressT, "xp_total" | "level" | "level_floor_xp" | "next_level_xp"> }) {
  const b = xpBar(p.xp_total, p.level_floor_xp, p.next_level_xp);
  return (
    <div className="xp-bar-wrap">
      <div className="level">Level {p.level}</div>
      <div
        className="xp-bar"
        role="progressbar"
        aria-label={`Level ${p.level} progress`}
        aria-valuemin={p.level_floor_xp}
        aria-valuemax={p.next_level_xp}
        aria-valuenow={Math.min(p.next_level_xp, Math.max(p.level_floor_xp, p.xp_total))}
      >
        <div className="xp-fill" style={{ width: `${(b.fraction * 100).toFixed(1)}%` }} />
      </div>
      <div className="muted">{b.inLevel} / {b.span} XP this level · {b.remaining} XP to level {p.level + 1}</div>
    </div>
  );
}

export function ErrorChart({ data }: { data: ProgressT["error_breakdown"] }) {
  const rows = data.filter((d) => d.category !== "none");
  if (!rows.length) return <p className="muted">No errors recorded yet.</p>;
  const max = Math.max(...rows.map((r) => r.count), 1);
  const labelW = 110;
  const barW = 320;
  const rowH = 26;
  const h = rows.length * rowH + 10;
  return (
    <svg className="bar-chart" width={labelW + barW + 50} height={h} role="img" aria-label={"Error breakdown: " + rows.map((r) => `${r.category} ${r.count}`).join(", ")}>
      {rows.map((r, i) => {
        const w = Math.max(2, (r.count / max) * barW);
        const y = 5 + i * rowH;
        return (
          <g key={r.category}>
            <text x={labelW - 8} y={y + 16} textAnchor="end" className="chart-label">{r.category}</text>
            <rect x={labelW} y={y + 3} width={w} height={rowH - 8} rx={3} className={`bar cat-${r.category}`} />
            <text x={labelW + w + 6} y={y + 16} className="chart-value">{r.count}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function speedTrendText(s: SpeedStat): string {
  if (s.accuracy < 0.8 || s.trend === "insufficient_data") return "insufficient data";
  return s.trend;
}

export function Progress() {
  const p = useAsync(() => api.progress(), []);
  const d = p.data;
  return (
    <div className="screen">
      <h2>Progress</h2>
      <ErrorBox error={p.error} />
      {p.loading && !d ? <Spinner label="Loading…" /> : null}
      {d ? (
        <>
          <section className="card stats-grid" aria-label="Summary">
            <XpBarView p={d} />
            <div className="stat"><div className="stat-num" data-testid="xp-total">{d.xp_total}</div><div className="muted">XP total</div></div>
            <div className="stat"><div className="stat-num">{pct(d.accuracy)}</div><div className="muted">accuracy ({d.attempts_total} attempts)</div></div>
            <div className="stat"><div className="stat-num">{d.reviews_due}</div><div className="muted">reviews due</div></div>
          </section>
          <section className="card" aria-label="Quests">
            <h3>Quests</h3>
            {d.quests.length === 0 ? <p className="muted">No quests.</p> : null}
            <ul className="quests">
              {d.quests.map((q) => (
                <li key={q.id}>
                  {q.done ? "✓ " : ""}{q.title} — {Math.min(q.progress, q.target)}/{q.target}
                  <progress value={Math.min(q.progress, q.target)} max={q.target} aria-label={q.title} />
                </li>
              ))}
            </ul>
          </section>
          <section className="card" aria-label="Error breakdown">
            <h3>Error breakdown</h3>
            <ErrorChart data={d.error_breakdown} />
          </section>
          <section className="card" aria-label="Speed">
            <h3>Speed</h3>
            <p className="muted">Speed compares like-for-like difficulty and unaided attempts only. MentorOS never estimates IQ.</p>
            {d.speed.length === 0 ? <p className="muted">No timed attempts yet.</p> : (
              <table className="data-table">
                <thead><tr><th scope="col">Skill</th><th scope="col">Difficulty</th><th scope="col">Samples</th><th scope="col">Median</th><th scope="col">Accuracy</th><th scope="col">Trend</th></tr></thead>
                <tbody>
                  {d.speed.map((s) => (
                    <tr key={`${s.skill_id}-${s.difficulty}`}>
                      <td>{d.skills.find((k) => k.id === s.skill_id)?.name ?? s.skill_id}</td>
                      <td>{s.difficulty}</td>
                      <td>{s.samples}</td>
                      <td>{fmtMs(s.median_ms)}</td>
                      <td>{pct(s.accuracy)}</td>
                      <td>{speedTrendText(s)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <section className="card" aria-label="Recent XP">
            <h3>Recent XP</h3>
            {d.recent_xp.length === 0 ? <p className="muted">No XP yet.</p> : (
              <ul>{d.recent_xp.map((e) => <li key={e.event_key}>+{e.amount} — {e.reason} <span className="muted">{fmtDate(e.created_at)}</span></li>)}</ul>
            )}
          </section>
          <section className="card" aria-label="Skill map">
            <h3>Skill map</h3>
            <SkillTree skills={d.skills} compact />
          </section>
        </>
      ) : null}
    </div>
  );
}
