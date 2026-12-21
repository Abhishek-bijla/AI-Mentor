import type { KeyboardEvent } from "react";
import type { SkillSummary } from "../api/contract";

export interface NodePos { id: string; x: number; y: number; depth: number }

/** Layered layout: column = longest prerequisite chain length. Cycle- and missing-id-safe. */
export function layoutSkills(skills: SkillSummary[], colW: number, rowH: number): Map<string, NodePos> {
  const byId = new Map(skills.map((s) => [s.id, s]));
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const d = (id: string): number => {
    const known = depth.get(id);
    if (known != null) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const s = byId.get(id);
    const v = s ? Math.max(-1, ...s.prerequisites.filter((p) => byId.has(p)).map(d)) + 1 : 0;
    visiting.delete(id);
    depth.set(id, v);
    return v;
  };
  const cols = new Map<number, string[]>();
  for (const s of skills) {
    const k = d(s.id);
    cols.set(k, [...(cols.get(k) ?? []), s.id]);
  }
  const pos = new Map<string, NodePos>();
  for (const [k, ids] of cols) {
    ids.forEach((id, i) => pos.set(id, { id, depth: k, x: 20 + k * colW, y: 20 + i * rowH }));
  }
  return pos;
}

/** Crown for mastered, star for proficient, ring of fresh unaided passes for unlocked. */
function NodeBadge({ s, nodeW, nodeH, compact }: { s: SkillSummary; nodeW: number; nodeH: number; compact: boolean }) {
  const cx = nodeW - (compact ? 12 : 18);
  const cy = nodeH / 2;
  if (s.state === "mastered") {
    return (
      <path className="node-badge badge-crown" data-badge="crown" aria-hidden="true"
        d={`M${cx - 9},${cy + 5} L${cx - 9},${cy - 5} L${cx - 4},${cy} L${cx},${cy - 8} L${cx + 4},${cy} L${cx + 9},${cy - 5} L${cx + 9},${cy + 5} Z`} />
    );
  }
  if (s.state === "proficient") {
    const r = 8;
    const pts = Array.from({ length: 10 }, (_, i) => {
      const a = (Math.PI / 5) * i - Math.PI / 2;
      const rr = i % 2 ? r * 0.45 : r;
      return `${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`;
    }).join(" ");
    return <polygon className="node-badge badge-star" data-badge="star" aria-hidden="true" points={pts} />;
  }
  if (s.state === "unlocked" && !compact) {
    const req = Math.max(1, s.mastery.required_passes);
    const frac = Math.min(1, s.mastery.fresh_unaided_passes / req);
    const r = 10;
    const circ = 2 * Math.PI * r;
    return (
      <g className="node-badge badge-ring" data-badge="ring" aria-hidden="true">
        <circle cx={cx} cy={cy} r={r} className="ring-bg" />
        <circle cx={cx} cy={cy} r={r} className="ring-fg" strokeDasharray={`${(circ * frac).toFixed(2)} ${circ.toFixed(2)}`}
          transform={`rotate(-90 ${cx} ${cy})`} />
        <text x={cx} y={cy + 3.5} textAnchor="middle" className="ring-text">{s.mastery.fresh_unaided_passes}/{req}</text>
      </g>
    );
  }
  return null;
}

const STATE_LABEL: Record<SkillSummary["state"], string> = {
  locked: "Locked",
  unlocked: "Unlocked",
  proficient: "Proficient",
  mastered: "Mastered",
};

interface Props {
  skills: SkillSummary[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  compact?: boolean;
}

export function SkillTree({ skills, selectedId, onSelect, compact }: Props) {
  const nodeW = compact ? 120 : 170;
  const nodeH = compact ? 34 : 52;
  const colW = nodeW + (compact ? 40 : 60);
  const rowH = nodeH + (compact ? 16 : 24);
  const pos = layoutSkills(skills, colW, rowH);
  const names = new Map(skills.map((s) => [s.id, s.name]));
  let w = 0;
  let h = 0;
  for (const p of pos.values()) {
    w = Math.max(w, p.x + nodeW + 20);
    h = Math.max(h, p.y + nodeH + 20);
  }
  if (!skills.length) return <p className="muted">No skills available.</p>;

  const activate = (s: SkillSummary) => {
    if (s.state !== "locked" && onSelect) onSelect(s.id);
  };
  const onKey = (e: KeyboardEvent, s: SkillSummary) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      activate(s);
    }
  };

  return (
    <div className="skill-tree-wrap">
      <svg
        className={"skill-tree" + (compact ? " compact" : "")}
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="xMinYMin meet"
        style={{ width: "100%", maxWidth: w, minWidth: Math.min(w, 560), height: "auto" }}
        role="group"
        aria-label="Skill tree"
      >
        <defs>
          <marker id={compact ? "arrow-c" : "arrow"} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className="edge-arrow" />
          </marker>
        </defs>
        {skills.flatMap((s) =>
          s.prerequisites.map((p) => {
            const a = pos.get(p);
            const b = pos.get(s.id);
            if (!a || !b) return null;
            const x1 = a.x + nodeW;
            const y1 = a.y + nodeH / 2;
            const x2 = b.x;
            const y2 = b.y + nodeH / 2;
            const mx = (x1 + x2) / 2;
            return (
              <path
                key={`${p}->${s.id}`}
                className="edge"
                d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                markerEnd={`url(#${compact ? "arrow-c" : "arrow"})`}
              />
            );
          }),
        )}
        {skills.map((s) => {
          const p = pos.get(s.id)!;
          const locked = s.state === "locked";
          const prereqs = s.prerequisites.map((id) => names.get(id) ?? id);
          const tip = locked
            ? `${s.name} — locked. Requires: ${prereqs.join(", ") || "none"}`
            : `${s.name} — ${STATE_LABEL[s.state]}. ${s.exercises_solved}/${s.exercises_total} solved, ${s.xp} XP` +
              (prereqs.length ? `. Prerequisites: ${prereqs.join(", ")}` : "");
          const interactive = !!onSelect;
          return (
            <g
              key={s.id}
              data-testid={`skill-${s.id}`}
              className={`skill-node state-${s.state}${selectedId === s.id ? " selected" : ""}${interactive && !locked ? " clickable" : ""}`}
              transform={`translate(${p.x}, ${p.y})`}
              role={interactive ? "button" : "img"}
              tabIndex={interactive ? 0 : undefined}
              aria-disabled={interactive && locked ? true : undefined}
              aria-pressed={interactive && !locked ? selectedId === s.id : undefined}
              aria-label={tip}
              onClick={() => activate(s)}
              onKeyDown={interactive ? (e) => onKey(e, s) : undefined}
            >
              <title>{tip}</title>
              <rect width={nodeW} height={nodeH} rx={8} />
              <text x={10} y={compact ? 21 : 22} className="node-name">
                {s.name.length > (compact ? 14 : 18) ? s.name.slice(0, compact ? 13 : 17) + "…" : s.name}
              </text>
              <NodeBadge s={s} nodeW={nodeW} nodeH={nodeH} compact={!!compact} />
              {!compact ? (
                <text x={10} y={40} className="node-sub">
                  {locked ? "🔒 locked" : `${STATE_LABEL[s.state]} · ${s.mastery.fresh_unaided_passes}/${s.mastery.required_passes}`}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <ul className="legend" aria-label="Skill state legend">
        {(["locked", "unlocked", "proficient", "mastered"] as const).map((st) => (
          <li key={st}><span className={`swatch state-${st}`} aria-hidden="true" /> {STATE_LABEL[st]}</li>
        ))}
      </ul>
    </div>
  );
}
