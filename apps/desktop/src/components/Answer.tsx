/** One question and its answer, with every end state visible: writing, cut off, stopped, failed, or not in the books. */
import type { Citation } from "../api/contract";
import type { Turn } from "../lib/useAsk";
import { Markdown } from "../lib/markdown";
import { Icon } from "./Icon";
import { pageLabel } from "./Sources";

export const CONTINUE = "Continue from where you stopped.";

export function Answer({ turn, onSource, onAgain, stepTitle, onStep }: {
  turn: Turn; onSource: (c: Citation) => void; onAgain: (q: string, general?: boolean) => void; stepTitle?: string; onStep?: () => void;
}) {
  const d = turn.done;
  const cited = turn.citations.map((c, i) => ({ c, n: i + 1 })).filter(({ n }) => !d?.used?.length || d.used.includes(n));
  return (
    <article className="turn" data-testid="turn" data-state={turn.state}>
      <h3 className="asked">{turn.question}</h3>
      {turn.answer ? <Markdown text={turn.answer} /> : null}
      {turn.status ? <p className="status" role="status"><span className="spinner" aria-hidden="true" /> {turn.status}</p> : null}
      {turn.state === "stopped" ? <p className="muted">{turn.answer ? "You stopped this answer." : "No answer was written."} <button type="button" className="text" onClick={() => onAgain(turn.question)}>Ask again</button></p> : null}
      {turn.state === "failed" ? <p className="notice" role="alert">{turn.error} <button type="button" className="text" onClick={() => onAgain(turn.question)}>Try again</button></p> : null}
      {d?.finish_reason === "length" ? <p className="notice">This answer reached its length limit. <button type="button" className="text" onClick={() => onAgain(CONTINUE)}>Continue</button></p> : null}
      {d?.finish_reason === "no_evidence" ? <p><button type="button" onClick={() => onAgain(turn.question, true)}>Answer with general knowledge</button></p> : null}
      {d?.unknown_pages?.length ? <p className="notice"><Icon name="warn" /> This mentions page {d.unknown_pages.join(", ")}, which is not in the passages below. Don't rely on that page number.</p> : null}
      {turn.meta?.conflict ? <p className="notice"><Icon name="warn" /> These passages come from different editions. Check which one your course uses.</p> : null}
      {turn.meta?.evidence === "none" && d?.finish_reason !== "no_evidence" ? <p className="muted">Your books had nothing on this, so this is general knowledge.</p> : null}
      {turn.meta?.evidence === "general" && turn.state === "done" ? <p className="muted">General knowledge. No book was checked.</p> : null}
      {cited.length ? (
        <p className="cites">{cited.map(({ c, n }) => (
          <button key={c.chunk_id} type="button" className="cite" disabled={c.available === false} onClick={() => onSource(c)} data-testid="cite">
            [{n}] {c.title}, {pageLabel(c)}{c.available === false ? " (removed)" : ""}
          </button>
        ))}</p>
      ) : null}
      {stepTitle && onStep ? <button type="button" onClick={onStep}><Icon name="learn" /> Show {stepTitle}</button> : null}
    </article>
  );
}
