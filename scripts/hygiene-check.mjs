#!/usr/bin/env node
// Hygiene & safety grep gate (spec §13.2 step 4). Exits non-zero when:
//   1. a source file under apps/*/src or packages/*/src carries an unfinished-work marker
//      (TODO, FIXME, XXX), filler text (lorem) or a fake-data fixture marker (placeholder-data);
//   2. any of the six hard-denied addresses (packages/shared/src/denylist.ts) appears in those
//      source trees outside denylist.ts and OrreryAssetRegistry.sol (case-insensitive);
//   3. the production Next.js build output (apps/web/.next) contains E2E_WALLET.
// Test, mock and fixture trees live outside the src directories and are not scanned.
//
// Usage: node scripts/hygiene-check.mjs [--require-web-build]

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const requireWebBuild = process.argv.includes("--require-web-build");

const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|sol|css|json|md|prisma|sql)$/;
const SKIP_DIRS = new Set(["node_modules", ".next", "dist", "out", "cache", ".turbo"]);

// Marker words are matched as whole words so identifiers such as "xxxSomething" or hex data do
// not trip the gate; "lorem" is case-insensitive to catch "Lorem ipsum".
const MARKERS = [
  { name: "TODO", re: /\bTODO\b/ },
  { name: "FIXME", re: /\bFIXME\b/ },
  { name: "XXX", re: /\bXXX\b/ },
  { name: "lorem", re: /\blorem\b/i },
  { name: "placeholder-data", re: /placeholder-data/i },
];

const DENYLIST_FILE = join("packages", "shared", "src", "denylist.ts");
const DENYLIST_ALLOWED = new Set([DENYLIST_FILE, join("packages", "contracts", "src", "core", "OrreryAssetRegistry.sol")]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (st.isFile()) out.push(p);
  }
  return out;
}

function sourceRoots() {
  const roots = [];
  for (const group of ["apps", "packages"]) {
    const base = join(ROOT, group);
    if (!existsSync(base)) continue;
    for (const pkg of readdirSync(base)) {
      const src = join(base, pkg, "src");
      if (existsSync(src) && statSync(src).isDirectory()) roots.push(src);
    }
  }
  return roots;
}

function deniedAddresses() {
  const text = readFileSync(join(ROOT, DENYLIST_FILE), "utf8");
  const block = text.slice(text.indexOf("HARD_DENIED"), text.indexOf("];", text.indexOf("HARD_DENIED")));
  const addrs = [...new Set((block.match(/0x[0-9a-fA-F]{40}/g) ?? []).map((a) => a.toLowerCase()))];
  if (addrs.length !== 6) {
    throw new Error(`expected 6 hard-denied addresses in ${DENYLIST_FILE}, found ${addrs.length}`);
  }
  return addrs;
}

const violations = [];
const denied = deniedAddresses();
let scanned = 0;

for (const root of sourceRoots()) {
  for (const file of walk(root)) {
    if (!SOURCE_EXT.test(file)) continue;
    scanned++;
    const rel = relative(ROOT, file);
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      for (const m of MARKERS) {
        if (m.re.test(line)) violations.push(`${rel}:${i + 1}: marker ${m.name}: ${line.trim().slice(0, 160)}`);
      }
      if (!DENYLIST_ALLOWED.has(rel)) {
        const lower = line.toLowerCase();
        for (const a of denied) {
          if (lower.includes(a)) violations.push(`${rel}:${i + 1}: hard-denied address ${a} outside denylist.ts / OrreryAssetRegistry.sol`);
        }
      }
    });
  }
}

const nextDir = join(ROOT, "apps", "web", ".next");
let webBuildScanned = false;
if (existsSync(nextDir)) {
  webBuildScanned = true;
  for (const file of walk(join(nextDir), [])) {
    if (file.split(sep).includes("cache")) continue;
    if (statSync(file).size > 50 * 1024 * 1024) continue;
    if (readFileSync(file).includes("E2E_WALLET")) violations.push(`${relative(ROOT, file)}: E2E_WALLET present in production build output`);
  }
} else if (requireWebBuild) {
  violations.push("apps/web/.next not found: build apps/web before running the gate with --require-web-build");
}

console.log(
  `hygiene-check: scanned ${scanned} source files; web build output ${webBuildScanned ? "scanned" : "not present (skipped)"}.`,
);
if (violations.length > 0) {
  console.error(`hygiene-check: ${violations.length} violation(s):`);
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}
console.log("hygiene-check: OK");
