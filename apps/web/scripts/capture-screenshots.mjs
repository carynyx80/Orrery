#!/usr/bin/env node
// Captures the docs/screenshots set from a running production server (`next build && next start -p 3100`).
// Usage: node apps/web/scripts/capture-screenshots.mjs [outDir] [--theme=light]
import { chromium } from "@playwright/test";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const theme = args.find((a) => a.startsWith("--theme="))?.split("=")[1] ?? "dark";
const outDir = path.resolve(args.find((a) => !a.startsWith("--")) ?? path.join(here, "../../../docs/screenshots"));
const base = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const executablePath = process.env.PW_CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "127.0.0.1,localhost" } : undefined;

const desktop = ["/", "/how-it-works", "/perps", "/swap", "/credit", "/earn", "/otc", "/burns", "/markets"];
const mobile = ["/", "/how-it-works"];
const slug = (p) => (p === "/" ? "home" : p.slice(1).replace(/\//g, "-"));
const suffix = theme === "dark" ? "" : `-${theme}`;

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath, proxy });
async function shoot(route, width, height, label) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: "reduce" });
  await ctx.addInitScript((t) => {
    localStorage.setItem("orrery_intro_seen", "1");
    localStorage.setItem("orrery_theme", t);
  }, theme);
  const page = await ctx.newPage();
  await page.goto(base + route, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(2500);
  const file = path.join(outDir, `${slug(route)}-${label}${suffix}.png`);
  await page.screenshot({ path: file, fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  console.log(`${file}${overflow > 0 ? `  [horizontal overflow ${overflow}px]` : ""}`);
  await ctx.close();
}
for (const r of desktop) await shoot(r, 1440, 900, "1440");
for (const r of mobile) await shoot(r, 390, 844, "390");
await browser.close();
