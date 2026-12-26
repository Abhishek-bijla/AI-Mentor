import { createElement, useEffect, useState } from "react";
import type { ReactNode } from "react";

const TAGS = new Set("math semantics mrow mi mn mo ms mtext mspace mfrac msqrt mroot msub msup msubsup munder mover munderover mtable mtr mtd mstyle mpadded mphantom menclose".split(" "));
const ATTRS = new Set("display mathvariant stretchy fence separator lspace rspace minsize maxsize width height depth voffset linethickness columnalign rowspacing columnspacing columnlines rowlines scriptlevel displaystyle accent accentunder notation movablelimits symmetric largeop".split(" "));
/** Only known formula elements and attributes become part of the page. */
function toReact(node: Node, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  const el = node as Element;
  if (node.nodeType !== Node.ELEMENT_NODE || !TAGS.has(el.localName)) return null; // "annotation" (the source text) is dropped too
  const props: Record<string, string | number> = { key };
  for (const a of el.attributes) if (ATTRS.has(a.name)) props[a.name] = a.value;
  return createElement(el.localName, props, ...[...el.childNodes].map(toReact));
}

type Render = (tex: string, display: boolean) => ReactNode;
let ready: Render | null = null;
let loading: Promise<void> | null = null;

/** KaTeX is loaded the first time an answer contains a formula. It only writes MathML, so it needs no fonts or styles of its own. */
export function loadMath(): Promise<void> {
  loading ??= import("katex").then(({ default: katex }) => {
    ready = (tex, display) => {
      try {
        // trust: false refuses links, images and raw HTML. Text in the formula is escaped by KaTeX.
        const html = katex.renderToString(tex, { output: "mathml", displayMode: display, throwOnError: true, strict: "ignore", trust: false, maxSize: 10, maxExpand: 100 });
        const math = new DOMParser().parseFromString(html, "text/html").querySelector("math"); // parsed apart from the page, so nothing in it runs
        return math && toReact(math, 0);
      } catch {
        return null; // not valid: show it as written
      }
    };
  }).catch(() => { loading = null; });
  return loading;
}

export function MathText({ tex, display }: { tex: string; display: boolean }) {
  const [, again] = useState(0);
  useEffect(() => {
    if (ready) return;
    let alive = true;
    void loadMath().then(() => alive && again(1));
    return () => { alive = false; };
  }, []);
  const math = tex.length < 2000 ? ready?.(tex, display) : null;
  if (!math) return <code className="math-raw">{tex}</code>;
  return <span className={display ? "math-block" : undefined}>{math}</span>;
}

const WORDS: [RegExp, string][] = [
  [/\\begin\{[^}]*\}|\\end\{[^}]*\}|\\left|\\right|\\displaystyle|\\,|\\;|\\!|\\quad|\\qquad/g, " "],
  [/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "$1 over $2"], [/\\sqrt\{([^{}]*)\}/g, "square root of $1"],
  [/\\(?:text|mathrm|mathbf|operatorname)\{([^{}]*)\}/g, "$1"],
  [/\\times|\\cdot/g, " times "], [/\\leq?\b/g, " at most "], [/\\geq?\b/g, " at least "], [/\\neq?\b/g, " is not "], [/\\to\b|\\rightarrow/g, " to "],
  [/\^\{?2\}?/g, " squared "], [/\^\{?([^{}\s])\}?/g, " to the power $1 "], [/_\{?([^{}\s]+)\}?/g, " $1 "], [/=/g, " equals "], [/\\\\|&/g, ", "], [/\\([a-zA-Z]+)/g, " $1 "], [/[{}]/g, " "],
];
/** A formula as words, for reading aloud. */
export function spokenMath(tex: string): string {
  return WORDS.reduce((t, [a, b]) => t.replace(a, b), tex).replace(/\s+/g, " ").trim();
}

/** Markdown with its formulas written as words. */
export const speakMath = (md: string) => md.replace(/\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|\\\(([\s\S]+?)\\\)|\$([^\s$](?:[^$\n]*[^\s$])?)\$(?!\w)/g,
  (_m, a?: string, b?: string, c?: string, d?: string) => ` ${spokenMath(a ?? b ?? c ?? d ?? "")} `);
