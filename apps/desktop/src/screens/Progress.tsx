import type { Progress as ProgressT, Remembering, SpeedStat } from "../api/contract";
import { api } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { xpBar } from "../lib/xp";
import { ErrorBox, Skeleton } from "../components/Common";
import { SkillTree } from "../components/SkillTree";
import { chapterNote, LevelBadge } from "./Chapters";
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

const QUESTIONS: [string, string][] = [
  ["Analyse my learning", "Analyse my learning. What is going well, what is weak, and what should I do next?"],
  ["What should I study next?", "What should I study next?"],
  ["Explain my mistakes", "Go through my mistakes so far and tell me what to fix first."],
];

/** First tries next to later ones, in the learner's own numbers. It states a direction only when there is enough to compare. */
export function RememberingView({ r }: { r: Remembering }) {
  const n = r.chapters.length;
  const gain = r.enough ? Math.round((r.later! - r.first!) * 100) : 0;
  return (
    <>
      <p>{!n ? "Nothing to compare yet. Check a chapter, then check it again when the app asks. The two results will appear here side by side."
        : !r.enough ? `Too early to say. Check ${r.needed} more ${r.needed === 1 ? "chapter" : "chapters"} a second time to see a direction.`
          : <strong>{Math.abs(gain) < 5 ? "About the same" : gain > 0 ? "You remember more now" : "You remember less now"}: {pct(r.first!)} right the first time, {pct(r.later!)} days later without help, over {n} chapters.</strong>}</p>
      {n ? (
        <table className="data-table">
          <thead><tr><th scope="col">Chapter</th><th scope="col">First check</th><th scope="col">Later, without help</th></tr></thead>
          <tbody>{r.chapters.map((c) => <tr key={`${c.document_id}-${c.title}`}><td>{c.title}</td><td>{c.first.correct} of {c.first.counted}</td><td>{c.later.correct} of {c.later.counted}</td></tr>)}</tbody>
        </table>
      ) : null}
      {r.lesson_reviews.total ? <p>Lesson reviews passed: {r.lesson_reviews.passed} of {r.lesson_reviews.total}.</p> : null}
      {n ? <p className="muted">The questions differ each time and only a few are asked, so small differences mean little. This can't tell how much of the change is due to the app.</p> : null}
    </>
  );
}

export function Progress({ onAsk, onChapters }: { onAsk?: (question: string) => void; onChapters?: (book: string) => void } = {}) {
  const chapters = useAsync(() => api.chapters(), []);
  const memory = useAsync(() => api.remembering(), []);
  const p = useAsync(() => api.progress(), []);
  const lessons = useAsync(() => api.lessons(), []);
  const d = p.data;
  const started = lessons.data?.filter((l) => l.standing.level !== "new") ?? [];
  return (
    <div className="page wide">
      <h1>Progress</h1>
      {onAsk ? (
        <section className="card" aria-label="Ask about your learning">
          <h2>Ask your tutor about your learning</h2>
          <p className="muted">The AI on this laptop reads your lessons, exercises, cards, notes, plan, books and chat titles. Nothing leaves this computer.</p>
          <div className="actions">{QUESTIONS.map(([label, q]) => <button key={label} type="button" onClick={() => onAsk(q)}>{label}</button>)}</div>
        </section>
      ) : null}
      <section aria-label="What you can do" data-testid="evidence">
        <h2>What your work shows</h2>
        <ErrorBox error={lessons.error} retry={lessons.reload} />
        {!lessons.data && !lessons.error ? <Skeleton lines={4} /> : null}
        {lessons.data && !started.length ? <p className="muted">Nothing yet. Open a lesson and solve a problem, and the result will be recorded here.</p> : null}
        <ul className="lines">
          {started.map((l) => (
            <li key={l.id} className="evidence-row">
              <div><strong>{l.concept}</strong><p>{l.standing.message}</p>
                <p className="muted tab-nums">On your own: {l.standing.counts.independent} · With help: {l.standing.counts.assisted} · Solution viewed: {l.standing.counts.reviewed} · Recalled later: {l.standing.counts.recall}</p></div>
              <span className="label">{l.standing.durable ? "Recalled later without help" : l.standing.level === "independent" ? "Needs a later check" : "Needs more evidence"}</span>
            </li>
          ))}
        </ul>
        <p className="muted">Reading, study time and XP never count as evidence of understanding.</p>
      </section>
      <section aria-label="Your books" data-testid="book-chapters">
        <h2>Your books</h2>
        <ErrorBox error={chapters.error} retry={chapters.reload} />
        {!chapters.data && !chapters.error ? <Skeleton lines={2} /> : null}
        {chapters.data?.length === 0 ? <p className="muted">No chapter checked yet. In the Library, choose Chapters next to a book.</p> : null}
        <ul className="lines">
          {chapters.data?.map((c) => (
            <li key={c.id} className="evidence-row">
              <div><strong>{c.title}</strong> <LevelBadge level={c.level} /><p className="muted">{c.book} · {chapterNote(c)}</p></div>
              {onChapters ? <button type="button" onClick={() => onChapters(c.document_id)}>Open</button> : null}
            </li>
          ))}
        </ul>
        {chapters.data?.length ? <p className="muted">The AI writes these questions, so read the result as a sign, not as proof. They earn no XP.</p> : null}
      </section>
      <section aria-label="Do you remember more?" data-testid="remembering">
        <h2>Do you remember more?</h2>
        <ErrorBox error={memory.error} retry={memory.reload} />
        {memory.data ? <RememberingView r={memory.data} /> : null}
      </section>
      <h2>Python track activity</h2>
      <ErrorBox error={p.error} retry={p.reload} />
      {p.loading && !d ? <Skeleton lines={8} /> : null}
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
