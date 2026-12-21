// Fails if src/api/contract.ts differs from contracts/api-v1.ts (ignoring the copy header line).
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, "../../../contracts/api-v1.ts");
const copy = resolve(here, "../src/api/contract.ts");

const norm = (s) => s.replace(/\r\n/g, "\n");
const a = norm(readFileSync(source, "utf8"));
const lines = norm(readFileSync(copy, "utf8")).split("\n");
if (!lines[0].startsWith("// COPY of contracts/api-v1.ts")) {
  console.error("check:contract FAILED: src/api/contract.ts is missing the copy header line");
  process.exit(1);
}
const b = lines.slice(1).join("\n");
if (a !== b) {
  const al = a.split("\n");
  const bl = b.split("\n");
  const n = Math.max(al.length, bl.length);
  for (let i = 0; i < n; i++) {
    if (al[i] !== bl[i]) {
      console.error(`check:contract FAILED: first difference at contract line ${i + 1}`);
      console.error(`  contracts/api-v1.ts : ${JSON.stringify(al[i])}`);
      console.error(`  src/api/contract.ts : ${JSON.stringify(bl[i])}`);
      break;
    }
  }
  process.exit(1);
}
console.log("check:contract OK: src/api/contract.ts matches contracts/api-v1.ts");
