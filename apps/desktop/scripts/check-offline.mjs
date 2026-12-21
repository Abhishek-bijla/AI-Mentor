// Fails if the production build references any http:// or https:// URL.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, "../dist");
if (!existsSync(join(dist, "index.html"))) {
  console.error("check:offline FAILED: dist/index.html not found — run `npm run build` first");
  process.exit(1);
}
// Namespace identifiers are not network fetches; SVG/XHTML/MathML namespace strings are tolerated.
const ALLOWED = [
  "http://www.w3.org/2000/svg",
  "http://www.w3.org/1999/xhtml",
  "http://www.w3.org/1998/Math/MathML",
  "http://www.w3.org/1999/xlink",
  "http://www.w3.org/XML/1998/namespace",
  "http://www.w3.org/2000/xmlns/",
  // @pixiv/three-vrm: licence notices / default licence metadata strings, and a three.js code comment.
  // Never fetched (the app's CSP also limits connections to 'self' and blob:).
  "https://github.com/pixiv/three-vrm/blob/release/LICENSE",
  "https://vrm.dev/licenses/1.0/",
  "http://hacksoflife.blogspot.ch/2009/11/per-pixel-tangent-space-normal-mapping.html",
];
const URL_RE = /https?:\/\/[^\s"'`)<>\\]*/g;
const bad = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    if (!/\.(html|js|mjs|css|json|svg|txt|map)$/.test(name)) continue;
    const text = readFileSync(p, "utf8");
    for (const m of text.matchAll(URL_RE)) {
      const url = m[0];
      if (ALLOWED.some((a) => url.startsWith(a))) continue;
      bad.push(`${relative(dist, p)}: ${url.slice(0, 120)}`);
    }
  }
}
walk(dist);
if (bad.length) {
  console.error(`check:offline FAILED: ${bad.length} external URL reference(s) in dist:`);
  for (const b of bad.slice(0, 50)) console.error("  " + b);
  process.exit(1);
}
console.log("check:offline OK: no external http(s) URLs in dist/ (XML namespace identifiers excluded)");
