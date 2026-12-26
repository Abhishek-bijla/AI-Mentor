/** Ctrl+K command palette: type to filter, arrows to move, Enter to run, Escape to close. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Icon, type IconName } from "./Icon";

export interface Command { id: string; label: string; hint?: string; icon: IconName; run: () => void }

export function Palette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const before = useRef<Element | null>(null);
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return commands.filter((c) => words.every((w) => `${c.label} ${c.hint ?? ""}`.toLowerCase().includes(w))).slice(0, 12);
  }, [commands, q]);
  useEffect(() => {
    before.current = document.activeElement;
    inputRef.current?.focus();
    return () => (before.current as HTMLElement | null)?.focus?.();
  }, []);
  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") setAt((i) => Math.min(i + 1, list.length - 1));
    else if (e.key === "ArrowUp") setAt((i) => Math.max(i - 1, 0));
    else if (e.key === "Enter") run(list[at]);
    else if (e.key !== "Tab") return;
    e.preventDefault(); // Tab stays inside: the input is the only stop
    e.stopPropagation();
  };
  return (
    <div className="palette-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={onKey}>
        <input ref={inputRef} role="combobox" aria-expanded="true" aria-controls="palette-list" aria-label="Search commands, lessons and books"
          aria-activedescendant={list[at] ? `cmd-${list[at].id}` : undefined} placeholder="Go to a lesson, book or command" value={q}
          onChange={(e) => { setQ(e.target.value); setAt(0); }} />
        <ul id="palette-list" role="listbox" aria-label="Results">
          {list.map((c, i) => (
            <li key={c.id} id={`cmd-${c.id}`} role="option" aria-selected={i === at} onMouseMove={() => setAt(i)} onClick={() => run(c)}>
              <Icon name={c.icon} /> <span>{c.label}</span>{c.hint ? <small>{c.hint}</small> : null}
            </li>
          ))}
          {list.length === 0 ? <li className="palette-empty">Nothing matches “{q}”.</li> : null}
        </ul>
      </div>
    </div>
  );
}
