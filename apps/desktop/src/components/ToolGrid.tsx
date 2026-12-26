import { TOOLS } from "../lib/toolList";
import { Icon } from "./Icon";
import type { Go } from "../App";

export function ToolGrid({ go, only }: { go: Go; only?: string[] }) {
  const list = only ? TOOLS.filter((t) => only.includes(t.id)) : TOOLS;
  return (
    <ul className="tool-grid">{list.map((t) => (
      <li key={t.id}><button type="button" className="tool-card" data-testid={`tool-${t.id}`} onClick={() => go({ screen: "tools", tool: t.id })}>
        <span className="tile" data-group={t.group}><Icon name={t.icon} /></span><span><strong>{t.name}</strong><small>{t.what}</small></span>
      </button></li>
    ))}</ul>
  );
}
