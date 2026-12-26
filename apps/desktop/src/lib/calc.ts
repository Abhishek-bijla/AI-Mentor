/** A small calculator language: numbers, x, + - * / ^ ! %, brackets and named functions. It is parsed here and never run as code. */
export type Fn = (x: number) => number;
export class CalcError extends Error {}

const FACTORIAL_MAX = 170;
const factorial = (n: number) => {
  if (n < 0 || !Number.isInteger(n)) throw new CalcError("! works only on whole numbers from 0.");
  if (n > FACTORIAL_MAX) return Infinity;
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};
// Rounding noise is removed where it arises, so a real small number such as 1.6e-19 is never shown as 0.
const near0 = (v: number) => (Math.abs(v) < 1e-15 ? 0 : v);
const minus = (a: number, b: number) => { const r = a - b; return Math.abs(r) < 1e-15 * Math.max(Math.abs(a), Math.abs(b)) ? 0 : r; };
const degree: Record<string, Fn> = {
  sin: (d) => near0(Math.sin(d * Math.PI / 180)), cos: (d) => near0(Math.cos(d * Math.PI / 180)),
  tan: (d) => (near0(Math.cos(d * Math.PI / 180)) === 0 ? NaN : Math.tan((d % 180) * Math.PI / 180)),
};
const CONSTANTS: Record<string, number> = { pi: Math.PI, "π": Math.PI, e: Math.E };
const PLAIN: Record<string, Fn> = {
  sqrt: Math.sqrt, "√": Math.sqrt, cbrt: Math.cbrt, ln: Math.log, log: Math.log10, log2: Math.log2, exp: Math.exp, abs: Math.abs,
  floor: Math.floor, ceil: Math.ceil, round: Math.round, asin: Math.asin, acos: Math.acos, atan: Math.atan, sin: Math.sin, cos: Math.cos, tan: Math.tan,
};
export const FUNCTIONS = Object.keys(PLAIN).filter((n) => n !== "√");
const NAMES = [...Object.keys(PLAIN), ...Object.keys(CONSTANTS), "x"].sort((a, b) => b.length - a.length);

type Token = { t: "num"; v: number } | { t: "name"; v: string } | { t: "op"; v: string };

function tokens(src: string): Token[] {
  const s = src.replace(/×|·/g, "*").replace(/÷/g, "/").replace(/[−–]/g, "-").replace(/\*\*/g, "^").replace(/²/g, "^2").replace(/³/g, "^3").toLowerCase();
  const out: Token[] = [];
  for (let i = 0; i < s.length;) {
    if (/\s/.test(s[i])) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/.exec(s.slice(i));
    if (num) { out.push({ t: "num", v: Number(num[0]) }); i += num[0].length; continue; }
    if ("+-*/^()!%".includes(s[i])) { out.push({ t: "op", v: s[i++] }); continue; }
    const name = NAMES.find((n) => s.startsWith(n, i));
    if (!name) throw new CalcError(s[i] === "," ? "Write numbers without commas, like 1000." : `I don't know “${/^[a-z]+/.exec(s.slice(i))?.[0] ?? s[i]}”.`);
    out.push({ t: "name", v: name });
    i += name.length;
  }
  return out;
}

export function compile(src: string, { degrees = false, allowX = false } = {}): Fn {
  if (src.length > 300) throw new CalcError("Keep it under 300 characters.");
  const ts = tokens(src);
  if (!ts.length) throw new CalcError("Type something to work out.");
  let i = 0;
  let depth = 0;
  const op = (v: string) => { const t = ts[i]; if (t?.t === "op" && t.v === v) { i++; return true; } return false; };
  const startsValue = () => { const t = ts[i]; return !!t && (t.t !== "op" || t.v === "("); };

  const sum = (): Fn => {
    if (++depth > 60) throw new CalcError("Too many brackets.");
    let a = product();
    for (;;) {
      const l = a;
      if (op("+")) { const r = product(); a = (x) => minus(l(x), -r(x)); }
      else if (op("-")) { const r = product(); a = (x) => minus(l(x), r(x)); }
      else { depth--; return a; }
    }
  };
  const product = (): Fn => {
    let a = signed();
    for (;;) {
      const l = a;
      if (op("*")) { const r = signed(); a = (x) => l(x) * r(x); }
      else if (op("/")) { const r = signed(); a = (x) => l(x) / r(x); }
      else if (ts[i]?.t === "num" && ts[i - 1].t === "num") throw new CalcError("Two numbers stand side by side. Put a sign between them.");
      else if (startsValue()) { const r = power(); a = (x) => l(x) * r(x); } // 2x, 3(4+1)
      else return a;
    }
  };
  const signed = (): Fn => {
    if (op("-")) { const a = signed(); return (x) => -a(x); }
    if (op("+")) return signed();
    return power();
  };
  const power = (): Fn => {
    const base = postfix();
    if (!op("^")) return base;
    const up = signed(); // right to left: 2^3^2 is 2^9, and 2^-1 works
    return (x) => base(x) ** up(x);
  };
  const postfix = (): Fn => {
    let a = value();
    for (;;) {
      const l = a;
      if (op("!")) a = (x) => factorial(l(x));
      else if (op("%")) a = (x) => l(x) / 100;
      else return a;
    }
  };
  const value = (): Fn => {
    const t = ts[i++];
    if (!t) throw new CalcError("Something is missing at the end.");
    if (t.t === "num") return () => t.v;
    if (t.t === "op") {
      if (t.v !== "(") throw new CalcError(`“${t.v}” needs a number before it.`);
      const inside = sum();
      if (!op(")")) throw new CalcError("A closing bracket is missing.");
      return inside;
    }
    if (t.v === "x") {
      if (!allowX) throw new CalcError("Use the graph tool for x.");
      return (x) => x;
    }
    if (t.v in CONSTANTS) return () => CONSTANTS[t.v];
    if (!op("(")) throw new CalcError(`Write ${t.v} with brackets, like ${t.v}(2).`);
    const inside = sum();
    if (!op(")")) throw new CalcError("A closing bracket is missing.");
    const f = PLAIN[t.v];
    if (degrees && /^(sin|cos|tan)$/.test(t.v)) return (x) => degree[t.v](inside(x));
    if (degrees && /^a(sin|cos|tan)$/.test(t.v)) return (x) => f(inside(x)) * 180 / Math.PI;
    return (x) => f(inside(x));
  };
  const all = sum();
  if (i < ts.length) throw new CalcError(`I can't read “${ts[i].v}” there.`);
  return all;
}

/** 0.1+0.2 shows 0.3: twelve digits is more than any study problem needs and hides rounding noise. */
export function show(v: number): string {
  if (Number.isNaN(v)) return "Not a real number";
  if (!Number.isFinite(v)) return v > 0 ? "Infinity, or divided by zero" : "Minus infinity, or divided by zero";
  if (Number.isSafeInteger(v)) return String(v || 0);
  const clean = Number(v.toPrecision(12));
  return clean !== 0 && (Math.abs(clean) >= 1e15 || Math.abs(clean) < 1e-6) ? clean.toExponential().replace("e+", " × 10^").replace("e", " × 10^") : String(clean);
}
