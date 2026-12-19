import { test as base, expect, type ConsoleMessage, type Page } from "@playwright/test";
import { HARD_DENIED } from "@orrery/shared";

/** Third-party hosts that are unreachable from CI sandboxes; their network errors are not app errors. */
const IGNORED_HOSTS = [
  "api.hyperliquid.xyz",
  "api.hyperliquid-testnet.xyz",
  "walletconnect.com",
  "walletconnect.org",
  "reown.com",
  "web3modal.org",
  "coinbase.com",
  "cca-lite.coinbase.com",
  "metamask.io",
];

function isIgnorable(msg: ConsoleMessage, origin: string): boolean {
  const text = msg.text();
  const url = msg.location().url ?? "";
  if (IGNORED_HOSTS.some((h) => text.includes(h) || url.includes(h))) return true;
  // Chrome logs a generic "Failed to load resource" for any failed request; only same-origin failures count.
  if (/Failed to load resource|net::ERR_/i.test(text) && url && !url.startsWith(origin)) return true;
  return false;
}

/** Marks the cinematic intro as seen so tests start on the page itself. */
export async function skipIntro(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("orrery_intro_seen", "1");
    } catch {
      /* storage unavailable */
    }
  });
}

export const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: async ({ page, baseURL }, use) => {
    const errors: string[] = [];
    const origin = new URL(baseURL ?? "http://127.0.0.1").origin;
    page.on("console", (msg) => {
      if (msg.type() === "error" && !isIgnorable(msg, origin)) errors.push(`console: ${msg.text()} @ ${msg.location().url}`);
    });
    page.on("pageerror", (err) => {
      if (!IGNORED_HOSTS.some((h) => err.message.includes(h))) errors.push(`pageerror: ${err.message}`);
    });
    await use(errors);
  },
});

export { expect };

/** A hard-denied address and its exact reason, from the single source of truth (packages/shared/src/denylist.ts). */
export const DENIED = HARD_DENIED[0]!;
