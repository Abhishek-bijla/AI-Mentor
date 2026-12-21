import { useEffect, useState } from "react";
import type { AttemptResult, ExercisePublic, Lesson, SkillSummary } from "../api/contract";
import { api, errorText } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { Markdown } from "../lib/markdown";
import { SkillTree } from "../components/SkillTree";
import { ExercisePanel } from "../components/Exercise";
import { ErrorBox, Spinner } from "../components/Common";
import { useGame } from "../components/Hud";
import { useCompanion } from "../components/Companion";

export function Learn() {
  const skills = useAsync(() => api.skills(), []);
  const { progress, refresh } = useGame();
  const companion = useCompanion();
  const [selected, setSelected] = useState<string | null>(null);
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [lessonErr, setLessonErr] = useState<string | null>(null);
  const [lessonLoading, setLessonLoading] = useState(false);
  const [practice, setPractice] = useState<ExercisePublic[]>([]);
  const [practiceBusy, setPracticeBusy] = useState(false);
  const [practiceErr, setPracticeErr] = useState<string | null>(null);

  useEffect(() => {
    if (!selected) return;
    let alive = true;
    setLessonLoading(true);
    setLesson(null);
    setLessonErr(null);
    setPractice([]);
    api
      .lesson(selected)
      .then((l) => alive && setLesson(l))
      .catch((e) => alive && setLessonErr(errorText(e)))
      .finally(() => alive && setLessonLoading(false));
    return () => {
      alive = false;
    };
  }, [selected]);

  const onResult = (r: AttemptResult) => {
    skills.reload(); // updated states may unlock dependants
    refresh(); // HUD + level-up celebration
    if (r.correct) companion.react("happy", companion.line("correct", r.attempt_id));
    else companion.react("encouraging", companion.line("incorrect", r.attempt_id));
    skills.setData((list) => list?.map((s: SkillSummary) => (s.id === r.skill.id ? r.skill : s)));
  };

  const newPractice = async () => {
    if (!selected) return;
    setPracticeBusy(true);
    setPracticeErr(null);
    try {
      const ex = await api.practice(selected);
      setPractice((xs) => [...xs, ex]);
    } catch (e) {
      setPracticeErr(errorText(e));
    } finally {
      setPracticeBusy(false);
    }
  };

  const skill = skills.data?.find((s) => s.id === selected);

  return (
    <div className="screen">
      <h2>Learn</h2>
      {progress && progress.xp_total === 0 && progress.attempts_total === 0 ? (
        <div className="card welcome">
          <p data-testid="welcome">Welcome! Pick a skill to start; every checked answer earns XP.</p>
          {companion.language === "hinglish" ? <p data-testid="welcome-hinglish" lang="hi-Latn">Chalo shuru karte hain! Koi bhi skill chuno, har sahi jawab pe XP milega.</p> : null}
        </div>
      ) : null}
      <ErrorBox error={skills.error} />
      {skills.loading && !skills.data ? <Spinner label="Loading skills…" /> : null}
      {skills.data ? (
        <section aria-label="Skill tree" className="card">
          <p className="muted">Select an unlocked skill. Locked skills show their prerequisites on hover/focus.</p>
          <SkillTree skills={skills.data} selectedId={selected} onSelect={setSelected} />
        </section>
      ) : null}
      {selected ? (
        <section aria-label="Lesson" className="lesson">
          {lessonLoading ? <Spinner label="Loading lesson…" /> : null}
          <ErrorBox error={lessonErr} />
          {lesson ? (
            <>
              <h2>{lesson.title}</h2>
              {skill ? <p className="muted">{skill.description}</p> : null}
              <div className="card">
                <h3>Analogy</h3>
                <Markdown text={lesson.analogy} />
              </div>
              <div className="card">
                <h3>Explanation</h3>
                <Markdown text={lesson.explanation} />
              </div>
              <div className="card">
                <h3>Worked example</h3>
                <pre className="code-block"><code>{lesson.worked_example.code}</code></pre>
                <Markdown text={lesson.worked_example.walkthrough} />
              </div>
              <h3>Exercises</h3>
              {lesson.exercises.length === 0 ? <p className="muted">No exercises for this skill.</p> : null}
              {lesson.exercises.map((ex) => (
                <ExercisePanel key={ex.id} exercise={ex} onResult={onResult} />
              ))}
              <div className="card">
                <h3>Extra practice</h3>
                <p className="muted">Generated practice — no XP. Each problem is verified by MiniPy.</p>
                <button type="button" onClick={newPractice} disabled={practiceBusy}>New practice problem</button>
                {practiceBusy ? <Spinner label="Generating…" /> : null}
                <ErrorBox error={practiceErr} />
              </div>
              {practice.map((ex) => (
                <ExercisePanel key={ex.id} exercise={ex} onResult={onResult} />
              ))}
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
