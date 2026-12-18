import { readFileSync, readdirSync } from "node:fs";
import { gzipSync, brotliCompressSync } from "node:zlib";

console.log("Asset\tBytes\tGzip bytes\tBrotli bytes");
for (const path of readdirSync("dist")) {
  if (!/^main\..*\.js$|\.wasm$/.test(path)) continue;
  const bytes = readFileSync(`dist/${path}`);
  console.log([path, bytes.length, gzipSync(bytes).length, brotliCompressSync(bytes).length].join("\t"));
}
