// Whether Snapshot on the Live page captures the whole window in a real browser.
//
//   node e2e/snapshot.mjs <page url> [<png file>]
//
// The page is served beforehand (`npm run build`, then `npx vite preview --port 4173`); this
// script starts nothing. It fails unless the toast "Snapshot saved" appears within 10 s: the
// toast of the 3D view alone does not count. It also fails when a request leaves the page's
// origin or the console reports an error. With a file named, the picture is written to it.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const WINDOW = { width: 1440, height: 900 };
/** How long the toast may take (ms). */
const TOAST_WITHIN_MS = 10000;
/** Long enough for the 3D view and the cards that ask once a second to show their data. */
const SETTLE_MS = 2000;
/** A browser installed beforehand; without it playwright takes its own. */
const CHROMIUM = "/opt/pw-browsers/chromium";

const [, , url, file] = process.argv;
if (!url) {
  console.error("usage: node e2e/snapshot.mjs <page url> [<png file>]");
  process.exit(2);
}
const origin = new URL(url).origin;
const problems = [];

const browser = await chromium.launch({
  executablePath: existsSync(CHROMIUM) ? CHROMIUM : undefined,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({ colorScheme: "dark", viewport: WINDOW, deviceScaleFactor: 1 });
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.protocol === "data:" || u.protocol === "blob:") return;
    if (u.origin !== origin) problems.push(`request outside the page's origin: ${r.url()}`);
  });
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`page: ${e.message}`));
  // The picture is the last canvas the page turns into a data URL before the toast.
  await page.addInitScript(() => {
    const toDataURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      window.__lastPicture = toDataURL.apply(this, args);
      return window.__lastPicture;
    };
  });

  await page.goto(url);
  await page.locator("canvas[data-snapshot]").waitFor();
  await page.waitForTimeout(SETTLE_MS);

  const start = Date.now();
  await page.getByRole("button", { name: "Snapshot", exact: true }).click();
  const toast = page.getByText(/^(Snapshot saved ·|Snapshot of the 3D view saved|could not save the snapshot)/);
  await toast.waitFor({ timeout: TOAST_WITHIN_MS });
  const text = await toast.textContent();
  console.log(`${text} (${Date.now() - start} ms)`);
  if (!text.startsWith("Snapshot saved")) problems.push("the window was not captured");

  if (file) {
    const picture = await page.evaluate(() => window.__lastPicture);
    mkdirSync(dirname(resolve(file)), { recursive: true });
    writeFileSync(file, Buffer.from(picture.split(",")[1], "base64"));
    console.log(file);
  }
} catch (e) {
  problems.push(e.message);
} finally {
  await browser.close();
}

if (problems.length) console.error(problems.join("\n"));
process.exit(problems.length ? 1 : 0);
