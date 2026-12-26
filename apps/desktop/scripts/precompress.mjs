// Write .br and .gz next to each built text or model file, so the server never spends time compressing.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const dir = join(import.meta.dirname, "..", "dist", "assets");
let before = 0, after = 0;
for (const name of readdirSync(dir).filter((f) => /\.(js|css|glb|svg|json)$/.test(f))) {
  const data = readFileSync(join(dir, name));
  const br = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: data.length > 2e6 ? 9 : 11 } });
  for (const [ext, out] of [[".br", br], [".gz", gzipSync(data, { level: 9 })]]) if (out.length < data.length * 0.95) writeFileSync(join(dir, name + ext), out);
  before += data.length;
  after += Math.min(br.length, data.length);
}
console.log(`precompress: ${(before / 1e6).toFixed(1)} MB to ${(after / 1e6).toFixed(1)} MB`);
