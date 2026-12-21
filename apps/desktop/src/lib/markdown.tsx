/**
 * Tiny safe markdown renderer. Produces React elements only (React escapes all text),
 * so no raw HTML from content can ever reach the DOM. Links are rendered as plain text.
 * Supported: headings, paragraphs, bold, italic (asterisk or underscore), `inline code`,
 * fenced code blocks, unordered and ordered lists.
 */
import type { ReactNode } from "react";

const INLINE_RE = /(`[^`]+`)|(\*\*(?=\S)[\s\S]*?\S\*\*)|(\*(?=\S)[^*]*?\S\*|\*\S\*)|(_(?=\S)[^_]*?\S_|_\S_)|(\[([^\]]+)\]\(([^)\s]*)\))/;

export function renderInline(text: string, key = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let n = 0;
  while (rest.length) {
    const m = INLINE_RE.exec(rest);
    if (!m) {
      out.push(rest);
      break;
    }
    if (m.index > 0) out.push(rest.slice(0, m.index));
    const k = `${key}.${n++}`;
    const tok = m[0];
    if (m[1]) out.push(<code key={k}>{tok.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k}>{renderInline(tok.slice(2, -2), k)}</strong>);
    else if (m[3] || m[4]) out.push(<em key={k}>{renderInline(tok.slice(1, -1), k)}</em>);
    else if (m[5]) {
      // Link: plain text only, never an anchor (offline app).
      const label = m[6];
      const href = m[7];
      out.push(<span key={k} className="md-link-text">{renderInline(label, k)}{href ? ` (${href})` : ""}</span>);
    }
    rest = rest.slice(m.index + tok.length);
  }
  return out;
}

type Block =
  | { t: "h"; level: number; text: string }
  | { t: "p"; text: string }
  | { t: "code"; lang: string; text: string }
  | { t: "ul" | "ol"; items: string[] };

export function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) blocks.push({ t: "p", text: para.join(" ") });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(```|~~~)\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      flushPara();
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp("^\\s*" + fence[1] + "\\s*$").test(lines[i])) body.push(lines[i++]);
      blocks.push({ t: "code", lang: fence[2], text: body.join("\n") });
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      flushPara();
      blocks.push({ t: "h", level: h[1].length, text: h[2].replace(/\s#+\s*$/, "") });
      continue;
    }
    const ul = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      flushPara();
      const t = ul ? "ul" : "ol";
      const prev = blocks[blocks.length - 1];
      const item = (ul ?? ol)![1];
      if (prev && prev.t === t) prev.items.push(item);
      else blocks.push({ t, items: [item] });
      continue;
    }
    if (line.trim() === "") {
      flushPara();
      // A blank line ends a list too.
      blocks.push({ t: "p", text: "" });
      continue;
    }
    const prev = blocks[blocks.length - 1];
    if (para.length === 0 && prev && (prev.t === "ul" || prev.t === "ol") && /^\s{2,}\S/.test(line)) {
      prev.items[prev.items.length - 1] += " " + line.trim();
      continue;
    }
    para.push(line.trim());
  }
  flushPara();
  return blocks.filter((b) => !(b.t === "p" && b.text === ""));
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks = parseBlocks(text ?? "");
  return (
    <div className={"md" + (className ? " " + className : "")}>
      {blocks.map((b, i) => {
        const k = "b" + i;
        switch (b.t) {
          case "h": {
            const level = Math.min(6, b.level + 2); // keep page outline: content headings start at h3
            const Tag = `h${level}` as "h3";
            return <Tag key={k}>{renderInline(b.text, k)}</Tag>;
          }
          case "code":
            return (
              <pre key={k} className="code-block">
                <code data-lang={b.lang || undefined}>{b.text}</code>
              </pre>
            );
          case "ul":
            return <ul key={k}>{b.items.map((it, j) => <li key={j}>{renderInline(it, `${k}.${j}`)}</li>)}</ul>;
          case "ol":
            return <ol key={k}>{b.items.map((it, j) => <li key={j}>{renderInline(it, `${k}.${j}`)}</li>)}</ol>;
          default:
            return <p key={k}>{renderInline(b.text, k)}</p>;
        }
      })}
    </div>
  );
}
