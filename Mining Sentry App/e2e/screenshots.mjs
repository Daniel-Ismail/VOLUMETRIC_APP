// Screenshots of every panel in both themes, over the mock backend of the built page.
//
//   node e2e/screenshots.mjs <page url> <output folder>
//
// The page is served beforehand (`npm run build`, then `npm run preview -- --port 4173`); this
// script starts nothing. For the dark theme and then the light one it saves the default layout,
// every panel of the window brought to the front once, the no-speed warning as it begins, and
// the default layout at the smallest window size. It fails when a request leaves the page's
// origin or the console reports an error.

import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

/** The panels in the registry's order, with their tab titles (src/panels/ids.ts). */
const PANELS = [
  ["view3d", "3D VIEW"],
  ["topview", "TOP VIEW"],
  ["profile", "CROSS-BELT PROFILE"],
  ["kpis", "KEY FIGURES"],
  ["raw", "RAW DATA"],
  ["tare", "TARE"],
  ["belt", "BELT"],
  ["filter", "OUTLIER FILTER"],
  ["connection", "CONNECTION"],
  ["settings", "SETTINGS"],
  ["dashboard", "BELT DASHBOARD"],
  ["spike", "SPIKE MONITOR"],
  ["export", "EXPORT"],
];

/** Panels opened from the toolbar (they float), with the button that opens them. */
const TOOLBAR = {
  dashboard: "DASHBOARD",
  filter: "OUTLIER FILTER",
  spike: "SPIKE MONITOR",
  export: "EXPORT",
  settings: "SETTINGS",
  connection: "CONNECTION",
};

const VIEWPORT = { width: 1440, height: 900 };
const SMALLEST = { width: 1280, height: 720 };
/** Long enough for the panels that poll once a second to show their data. */
const SETTLE_MS = 2000;
/** Long enough for the next snapshot, short enough that the warning's toast is still up. */
const WARNING_MS = 700;

const [, , url, outArg] = process.argv;
if (!url || !outArg) {
  console.error("usage: node e2e/screenshots.mjs <page url> <output folder>");
  process.exit(2);
}
const out = resolve(outArg);
mkdirSync(out, { recursive: true });
const origin = new URL(url).origin;

const requests = [];
const foreign = [];
const errors = [];

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on("request", (r) => {
    const u = new URL(r.url());
    requests.push(r.url());
    if (u.protocol !== "data:" && u.protocol !== "blob:" && u.origin !== origin) foreign.push(r.url());
  });
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()} (${m.location().url})`);
  });
  page.on("pageerror", (e) => errors.push(`page: ${e.message}`));

  await page.goto(url);

  const toolbar = (label) => page.getByRole("navigation").getByRole("button", { name: label, exact: true });
  const tab = (title) =>
    page.locator(".dv-tab").filter({ has: page.getByText(title, { exact: true }) });
  const shot = async (name) => {
    await page.waitForTimeout(SETTLE_MS);
    await page.screenshot({ path: join(out, `${name}.png`) });
    console.log(`${name}.png`);
  };

  /**
   * A fresh start at `viewport` in `theme`: no saved layout, so the dock builds the default
   * one for that size. The mock starts dark; the light theme is chosen through SETTINGS, which
   * sends settings_set({ theme }) to the mock.
   */
  const freshStart = async (viewport, theme) => {
    await page.setViewportSize(viewport);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.locator(".dv-tab").first().waitFor();
    if (theme === "light") {
      await toolbar(TOOLBAR.settings).click();
      await page.getByRole("button", { name: "light", exact: true }).click();
      await tab("SETTINGS").locator(".dv-default-tab-action").click();
    }
    await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
  };

  for (const theme of ["dark", "light"]) {
    await freshStart(VIEWPORT, theme);
    await shot(`${theme}-default`);

    for (const [id, title] of PANELS) {
      const button = TOOLBAR[id];
      if (button) await toolbar(button).click();
      else await tab(title).click();
      await tab(title).waitFor();
      await shot(`${theme}-${id}`);
      if (button) await tab(title).locator(".dv-default-tab-action").click();
    }
    // A warning as it begins: no belt speed. The speed is typed as 0 in the BELT panel (MANUAL
    // at start), which sends settings_set({ speed: 0 }); the warning shows on the SPEED AND FLOW
    // card, in the status line and as a toast, taken while the toast is up.
    await tab("BELT").click();
    const speed = page.getByLabel(/^BELT SPEED/);
    await speed.fill("0");
    await speed.press("Enter");
    await page.getByRole("status").filter({ hasText: "BELT SPEED NOT SET" }).first().waitFor();
    await page.waitForTimeout(WARNING_MS);
    await page.screenshot({ path: join(out, `${theme}-no-speed.png`) });
    console.log(`${theme}-no-speed.png`);

    await freshStart(SMALLEST, theme);
    await shot(`${theme}-1280x720`);
  }
} finally {
  await browser.close();
}

console.log(`requests: ${requests.length}, unique:`);
for (const u of [...new Set(requests)]) console.log(`  ${u}`);
let failed = false;
if (foreign.length) {
  failed = true;
  console.error(`requests outside ${origin}:`);
  for (const u of foreign) console.error(`  ${u}`);
}
if (errors.length) {
  failed = true;
  console.error("console errors:");
  for (const e of errors) console.error(`  ${e}`);
}
process.exit(failed ? 1 : 0);
