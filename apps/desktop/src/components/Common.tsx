import type { Diagnosis, TestResult, XpEvent } from "../api/contract";

export function ErrorBox({ error, retry }: { error: string | null | undefined; retry?: () => void }) {
  if (!error) return null;
  return <div className="error-box" role="alert">{error} {retry ? <button type="button" className="text" onClick={retry}>Try again</button> : null}</div>;
}

/** Grey lines in the shape of what is loading, so the page doesn't jump when it arrives. */
export function Skeleton({ lines = 3, label = "Loading" }: { lines?: number; label?: string }) {
  return <div className="skeleton" role="status"><span className="sr-only">{label}</span>{Array.from({ length: lines }, (_, i) => <i key={i} aria-hidden="true" />)}</div>;
}

export function Spinner({ label }: { label: string }) {
  return (
    <span className="spinner-wrap" role="status">
      <span className="spinner" aria-hidden="true" /> {label}
    </span>
  );
}

export function TestsTable({ tests }: { tests: TestResult[] }) {
  if (!tests.length) return null;
  return (
    <table className="data-table">
      <caption>Tests</caption>
      <thead>
        <tr><th scope="col">Test</th><th scope="col">Result</th><th scope="col">Expected</th><th scope="col">Actual</th></tr>
      </thead>
      <tbody>
        {tests.map((t, i) => (
          <tr key={i} className={t.passed ? "pass" : "fail"}>
            <td><code>{t.name}</code></td>
            <td>{t.passed ? "✓ pass" : "✗ fail"}</td>
            <td><code>{t.expected}</code></td>
            <td><code>{t.actual}</code>{t.error ? <div className="muted">{t.error}</div> : null}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function DiagnosisView({ d }: { d: Diagnosis }) {
  return (
    <div className="diagnosis">
      <span className={`badge cat-${d.category}`}>{d.category}</span>{" "}
      <span>{d.detail}</span>
      {d.line != null ? <span className="muted"> (line {d.line})</span> : null}
      {d.confirm_question ? <p className="confirm-q"><strong>Check yourself:</strong> {d.confirm_question}</p> : null}
    </div>
  );
}

export function xpSummary(events: XpEvent[]): string {
  const total = events.reduce((s, e) => s + e.amount, 0);
  return `+${total} XP — ${events.map((e) => e.reason).join(", ")}`;
}
