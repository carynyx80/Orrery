#!/usr/bin/env node
// CI hygiene: fails if any test-only wallet hook ("E2E_WALLET") leaked into the production Next.js build output.
// Usage (after `next build`): node apps/web/scripts/check-build-hygiene.mjs [path/to/.next]
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] ?? path.join(here, "..", ".next"));
const NEEDLE = "E2E_WALLET";
const SKIP_DIRS = new Set(["cache"]); // webpack cache holds source maps of every module, including test files

if (!existsSync(root)) {
  console.error(`check-build-hygiene: ${root} does not exist; run \`next build\` first.`);
  process.exit(2);
}

const hits = [];
let scanned = 0;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(p);
      continue;
    }
    scanned++;
    if (readFileSync(p).includes(NEEDLE)) hits.push(path.relative(root, p));
  }
}
walk(root);

if (hits.length > 0) {
  console.error(`check-build-hygiene: "${NEEDLE}" found in ${hits.length} build file(s):`);
  for (const h of hits) console.error(`  - ${h}`);
  process.exit(1);
}
console.log(`check-build-hygiene: OK (${scanned} files in ${path.relative(process.cwd(), root) || root}, no "${NEEDLE}")`);
