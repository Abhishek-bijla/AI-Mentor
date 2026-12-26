/**
 * Tiny safe markdown renderer. Produces React elements (React escapes all text) and KaTeX MathML,
 * so no raw HTML from content can ever reach the DOM. Links are rendered as plain text.
 * Supported: headings, paragraphs, bold, italic (asterisk or underscore), `inline code`,
 * fenced code blocks, unordered and ordered lists, tables, rules and formulas (KaTeX, see mathText).
 */
import type { ReactNode } from "react";
import { MathText } from "./mathText";

const INLINE_RE = new RegExp([
  /(?<code>`[^`]+`)/,
  /\\\[(?<block>[\s\S]+?)\\\]/, /\$\$(?<block2>[\s\S]+?)\$\$/, /\\\((?<math>[\s\S]+?)\\\)/,
  /\$(?<math2>[^\s$](?:[^$\n]*[^\s$])?)\$(?!\w)/, // not "$5 and $6"
  /(?<strong>\*\*(?=\S)[\s\S]*?\S\*\*)/,
  /(?<em>\*(?=\S)[^*]*?\S\*|\*\S\*|_(?=\S)[^_]*?\S_|_\S_)/,
  /\[(?<label>[^\]]+)\]\((?<href>[^)\s]*)\)/,
].map((r) => r.source).join("|"));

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
    const g = m.groups!;
    const block = g.block ?? g.block2;
    const math = block ?? g.math ?? g.math2;
    if (g.code) out.push(<code key={k}>{g.code.slice(1, -1)}</code>);
    else if (math) out.push(<MathText key={k} tex={math.trim()} display={block != null} />);
    else if (g.strong) out.push(<strong key={k}>{renderInline(g.strong.slice(2, -2), k)}</strong>);
    else if (g.em) out.push(<em key={k}>{renderInline(g.em.slice(1, -1), k)}</em>);
    // Link: plain text only, never an anchor (offline app).
    else out.push(<span key={k} className="md-link-text">{renderInline(g.label, k)}{g.href ? ` (${g.href})` : ""}</span>);
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

/** Cells of a table row. A | inside `code` or written as \| belongs to the cell. */
const cells = (line: string) => (line.trim().replace(/^\||(?<!\\)\|$/g, "").match(/(?:`[^`]*`|\\\||[^|])+|(?<=\|)(?=\|)/g) ?? []).map((c) => c.trim().replace(/\\\|/g, "|"));

type Block =
  | { t: "h"; level: number; text: string }
  | { t: "p"; text: string }
  | { t: "code"; lang: string; text: string }
  | { t: "ul" | "ol"; items: string[] }
  | { t: "table"; head: string[]; rows: string[][] }
  | { t: "hr" };

export function parseBlocks(src: string): Block[] {
  // "\[\[2, 0\], \[0, 1\]\]" is a list of lists with escaped brackets, not a formula.
  const lines = src.replace(/\r\n?/g, "\n").replace(/\\\[[ \t]*\\\[[^\n]*?\\\][ \t]*\\\]/g, (m) => m.replace(/\\([[\]])/g, "$1")).split("\n");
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
    const open = /^\s*(\\\[|\$\$)/.exec(line);
    if (open) { // a formula over several lines: its "+" and "-" lines are not list items
      const close = open[1] === "$$" ? "$$" : "\\]";
      let all = line.trim();
      while (all.indexOf(close, 2) < 0 && i + 1 < lines.length && lines[i + 1].trim()) all += "\n" + lines[++i].trim();
      const last = blocks[blocks.length - 1];
      if (para.length) para.push(all);
      else if (/^\s{2,}/.test(line) && last && (last.t === "ul" || last.t === "ol")) last.items[last.items.length - 1] += " " + all;
      else para.push(all);
      continue;
    }
    if (line.includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] ?? "") && (lines[i + 1] ?? "").includes("|")) {
      flushPara();
      const head = cells(line);
      const rows: string[][] = [];
      i++;
      while (i + 1 < lines.length && lines[i + 1].includes("|")) rows.push(cells(lines[++i]));
      blocks.push({ t: "table", head, rows });
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flushPara();
      blocks.push({ t: "hr" });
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
          case "hr":
            return <hr key={k} />;
          case "table":
            return (
              <div key={k} className="md-table" tabIndex={0} role="group" aria-label="Table">
                <table>
                  <thead><tr>{b.head.map((c, j) => <th key={j} scope="col">{renderInline(c, `${k}.h${j}`)}</th>)}</tr></thead>
                  <tbody>{b.rows.map((row, j) => <tr key={j}>{b.head.map((_, x) => <td key={x}>{renderInline(row[x] ?? "", `${k}.${j}.${x}`)}</td>)}</tr>)}</tbody>
                </table>
              </div>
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
