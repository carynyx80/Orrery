import { DENIED, expect, skipIntro, test } from "./fixtures";

test.describe("intro", () => {
  test("skip dismisses the intro and the choice persists in localStorage", async ({ page }) => {
    await page.goto("/");
    const intro = page.getByRole("dialog", { name: /Welcome to Orrery/i });
    await expect(intro).toBeVisible();
    await intro.getByRole("button", { name: "Skip" }).click();
    await expect(intro).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("orrery_intro_seen"))).toBe("1");

    await page.reload();
    await expect(page.locator("main").first()).toBeVisible();
    // Give the client effect a chance to (not) reopen it.
    await page.waitForTimeout(800);
    await expect(page.getByRole("dialog", { name: /Welcome to Orrery/i })).toHaveCount(0);
  });
});

test.describe("theme", () => {
  test("dark/light swap persists across reloads", async ({ page }) => {
    await skipIntro(page);
    await page.goto("/swap");
    const html = page.locator("html");
    await expect(html).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Switch to light theme" }).first().click();
    await expect(html).toHaveAttribute("data-theme", "light");
    expect(await page.evaluate(() => localStorage.getItem("orrery_theme"))).toBe("light");

    await page.reload();
    await expect(html).toHaveAttribute("data-theme", "light");
    await page.getByRole("button", { name: "Switch to dark theme" }).first().click();
    await expect(html).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(html).toHaveAttribute("data-theme", "dark");
  });
});

test.describe("hard-deny list", () => {
  test("pasting a hard-denied address in the Swap token selector shows the red block banner", async ({ page }) => {
    await skipIntro(page);
    await page.goto("/swap");
    await page.getByRole("button", { name: /^Token to receive:/ }).click();
    const dialog = page.getByRole("dialog", { name: "Token to receive" });
    await dialog.getByPlaceholder("Search symbol or paste 0x address").fill(DENIED.address);
    const banner = dialog.getByRole("alert");
    await expect(banner).toContainText("Blocked: hard-denied address");
    await expect(banner).toContainText(DENIED.reason);
    await expect(banner).toHaveClass(/border-negative/);
    await expect(dialog.getByRole("option")).toHaveCount(0);
  });

  test("pasting a hard-denied address in the OTC wizard shows the red block banner", async ({ page }) => {
    await skipIntro(page);
    await page.goto("/otc");
    await page.getByRole("button", { name: "Create deal" }).first().click();
    const wizard = page.getByRole("dialog", { name: "Create OTC block deal" });
    await expect(wizard).toBeVisible();
    await wizard.getByRole("button", { name: /^Token to sell:/ }).click();
    const selector = page.getByRole("dialog", { name: "Token to sell" });
    await selector.getByPlaceholder("Search symbol or paste 0x address").fill(DENIED.address);
    const banner = selector.getByRole("alert");
    await expect(banner).toContainText("Blocked: hard-denied address");
    await expect(banner).toContainText(DENIED.reason);
    await expect(selector.getByRole("option")).toHaveCount(0);
  });
});

test.describe("credit", () => {
  test("health simulator responds to collateral, debt and price-shock input", async ({ page }) => {
    await skipIntro(page);
    await page.goto("/credit");
    const sim = page.locator("section").filter({ has: page.getByRole("heading", { name: "Health factor & liquidation simulator" }) });
    const amount = sim.getByLabel("Amount", { exact: true }).first();
    await expect(amount).toBeVisible({ timeout: 30_000 });

    const collateralValue = sim.locator("div", { has: page.getByText("Collateral value", { exact: true }) }).last();
    await expect(collateralValue).toHaveText(/Collateral value\$0\.00$/);
    await amount.fill("2");
    // Value comes from the live Chainlink WETH/USD feed on Robinhood Chain.
    await expect(collateralValue).not.toHaveText(/Collateral value\$0\.00$/, { timeout: 30_000 });

    const hf = sim.getByText("Health factor", { exact: true }).locator("xpath=following-sibling::div[1]");
    await expect(hf).toHaveText("∞");
    await sim.getByLabel("USDG debt").fill("1000");
    await expect(hf).toHaveText(/^\d+\.\d{2}$/);
    const before = (await hf.textContent()) ?? "";
    await sim.getByLabel(/Price shock/i).fill("-40");
    await expect(hf).not.toHaveText(before);
  });
});

test.describe("routing & honest empty states", () => {
  test("/otc/[dealId] private-link route renders a not-deployed or not-found state", async ({ page }) => {
    await skipIntro(page);
    const res = await page.goto("/otc/42");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Deal #42" })).toBeVisible();
    await expect(page.getByText(/OrreryOTC is not deployed|does not exist/i).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /Back to OTC Desk/ })).toBeVisible();
  });

  test("burns ledger renders the honest empty state", async ({ page }) => {
    await skipIntro(page);
    await page.goto("/burns");
    await expect(page.getByRole("heading", { name: "Burns", exact: true })).toBeVisible();
    await expect(page.getByText("0.00 USDG — No buyback-and-burns executed yet").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Execute Buyback & Burn" })).toBeDisabled();
  });
});

test.describe("marketing pages", () => {
  for (const path of ["/", "/how-it-works"]) {
    test(`${path} renders with no console errors`, async ({ page, consoleErrors }) => {
      await skipIntro(page);
      await page.goto(path);
      await expect(page.locator("main").first()).toBeVisible();
      await expect(page.locator("h1").first()).toBeVisible();
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await page.waitForTimeout(1500);
      expect(consoleErrors).toEqual([]);
    });
  }
});

test.describe("referral capture", () => {
  test("?ref=CODE is stored upper-cased, first touch wins, invalid codes are ignored", async ({ page }) => {
    await skipIntro(page);
    await page.goto("/?ref=x!");
    await expect(page.locator("main").first()).toBeVisible();
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => localStorage.getItem("orrery_ref_code"))).toBeNull();

    await page.goto("/swap?ref=moon42");
    await expect.poll(() => page.evaluate(() => localStorage.getItem("orrery_ref_code"))).toBe("MOON42");
    expect(new URL(page.url()).searchParams.get("ref")).toBe("moon42");

    await page.goto("/?ref=OTHER7");
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => localStorage.getItem("orrery_ref_code"))).toBe("MOON42");
  });
});

test.describe("metadata routes", () => {
  test("robots.txt, sitemap.xml and the OG image are served", async ({ request }) => {
    const robots = await request.get("/robots.txt");
    expect(robots.ok()).toBe(true);
    expect(await robots.text()).toContain("Sitemap: https://www.orrery.fit/sitemap.xml");
    const sitemap = await request.get("/sitemap.xml");
    expect(sitemap.ok()).toBe(true);
    const xml = await sitemap.text();
    for (const p of ["/how-it-works", "/perps", "/docs/trust"]) expect(xml).toContain(`https://www.orrery.fit${p}<`);
    const og = await request.get("/opengraph-image");
    expect(og.ok()).toBe(true);
    expect(og.headers()["content-type"]).toContain("image/png");
  });
});
