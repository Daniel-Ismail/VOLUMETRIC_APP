// Pictures of every page and sheet in both themes, over the simulated data of the built page.
//
//   node e2e/screenshots.mjs <page url> <output folder>
//
// The page is served beforehand (`npm run build`, then `npx vite preview --port 4173`); this
// script starts nothing. The files are named <theme>-<page>-<width>x<height>.png. It fails when
// a request leaves the page's origin, the console reports an error, the Live page or its Sensors
// card scrolls or its profile is too low to read.

import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const FULL = { width: 1440, height: 900 };
const SMALLEST = { width: 1280, height: 720 };
/** A full-HD screen at 125 % scaling. */
const SCALED = { width: 1536, height: 864 };
/** The window of a page of its own. */
const PAGE_WINDOW = { width: 1100, height: 760 };
/** The same at its smallest. */
const SMALLEST_PAGE_WINDOW = { width: 960, height: 600 };
/** The least height of the profile's plot (px), by the picture's name and the height of the window. */
const LEAST_PLOT = {
  live: { 900: 80, 720: 40 },
  "no-speed": { 900: 80, 864: 60 },
  "no-speed-wander": { 900: 80, 864: 40 },
};
/** Long enough for the cards that ask once a second to show their data. */
const SETTLE_MS = 2000;
/** Long enough for the next snapshot, short enough that the warning's toast is still up. */
const WARNING_MS = 700;
/** Long enough for the toast of a warning to be gone. */
const TOAST_GONE_MS = 7000;
/** A browser installed beforehand; without it playwright takes its own. */
const CHROMIUM = "/opt/pw-browsers/chromium";

const [, , url, outArg] = process.argv;
if (!url || !outArg) {
  console.error("usage: node e2e/screenshots.mjs <page url> <output folder>");
  process.exit(2);
}
const out = resolve(outArg);
mkdirSync(out, { recursive: true });
const origin = new URL(url).origin;

const requests = new Set();
const foreign = new Set();
const errors = [];
const misfits = [];

/** Notes what `page` asks for and what goes wrong in it. */
function watch(page) {
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.protocol === "data:" || u.protocol === "blob:") return;
    requests.add(r.url());
    if (u.origin !== origin) foreign.add(r.url());
  });
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()} (${m.location().url})`);
  });
  page.on("pageerror", (e) => errors.push(`page: ${e.message}`));
}

const button = (scope, name) => scope.getByRole("button", { name, exact: true });

async function shot({ page, theme }, name, settle = SETTLE_MS) {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(settle);
  const { width, height } = page.viewportSize();
  const file = `${theme}-${name}-${width}x${height}.png`;
  await page.screenshot({ path: join(out, file) });
  console.log(file);
}

/** The pages in the sidebar's order, by the title of their buttons. */
async function pageTitles({ page }) {
  const buttons = page.locator('nav[aria-label="Pages"] button');
  await buttons.first().waitFor();
  const titles = await buttons.evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? b.textContent.trim()));
  if (titles.length !== 6) throw new Error(`six pages expected, found: ${titles.join(", ")}`);
  return titles;
}

async function open({ page }, title) {
  await page.locator('nav[aria-label="Pages"]').getByRole("button", { name: title }).click();
}

/** A page in the window of its own, in the size the app opens it with unless another is given. */
async function pageWindow({ page: main, theme }, name, size = PAGE_WINDOW) {
  const page = await main.context().newPage();
  watch(page);
  await page.setViewportSize(size);
  await page.goto(new URL(`?window=${name}`, url).href);
  await page.getByRole("heading", { name: `Mining Sentry · ${name === "history" ? "History" : "Alerts"}` }).waitFor();
  await shot({ page, theme }, `window-${name}`);
  await page.close();
}

/** A picture of the Live page, which has to fit the window as it is. */
async function liveShot(at, name, settle) {
  await shot(at, name, settle);
  const over = await at.page.locator("main").evaluate((el) => el.scrollHeight - el.clientHeight);
  const { width, height } = at.page.viewportSize();
  const where = `${at.theme}-${name} at ${width}x${height}`;
  if (over > 0) misfits.push(`${where} scrolls by ${over} px`);
  const sensors = await at.page
    .getByRole("region", { name: "Sensors", exact: true })
    .locator("ul")
    .evaluate((ul) => ({ content: ul.parentElement.scrollHeight, room: ul.parentElement.clientHeight }));
  if (sensors.content > sensors.room) {
    misfits.push(`${where}: the sensors take ${sensors.content} px, their card has ${sensors.room}`);
  }
  const least = LEAST_PLOT[name]?.[height];
  if (least === undefined) return;
  const plot = await at.page.getByRole("region", { name: "Profile across the belt" }).locator(".u-over").boundingBox();
  if (plot.height < least) misfits.push(`${where}: the profile's plot is ${plot.height} px high, less than ${least}`);
}

/** The page as it opens; the Data page, which keeps its tab, on the first one. */
async function plainPage(at, title) {
  await open(at, title);
  if (title.startsWith("Data")) await at.page.getByRole("tab").first().click();
  await (title === "Live" ? liveShot : shot)(at, title.toLowerCase());
}

/** The lower end of a page that is taller than the window. */
async function pageEnd(at, title) {
  await open(at, title);
  await at.page.locator("main section").last().scrollIntoViewIfNeeded();
  await at.page.evaluate(() => {
    for (const el of document.querySelectorAll("main, main *")) {
      if (el.querySelector("section")) el.scrollTop = el.scrollHeight;
    }
  });
  await shot(at, `${title.toLowerCase()}-end`);
}

async function dataPage(at) {
  await open(at, "Data");
  for (const tab of await at.page.getByRole("tab").all()) {
    await tab.click();
    await shot(at, `data-${(await tab.textContent()).trim().toLowerCase()}`);
  }
}

async function historyPage(at) {
  await open(at, "History");
  for (const range of await at.page.getByRole("group", { name: "Range" }).getByRole("button").all()) {
    await range.click();
    await shot(at, `history-${(await range.textContent()).trim().toLowerCase()}`);
  }
}

async function closeSheet({ page }) {
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
}

async function connectionSheet(at) {
  await at.page.getByTitle("Connection", { exact: true }).click();
  await at.page.getByRole("dialog", { name: "Connection" }).waitFor();
  await shot(at, "connection");
  await closeSheet(at);
}

async function openExport({ page }) {
  await button(page, "Export").click();
  const sheet = page.getByRole("dialog", { name: "Export" });
  await sheet.waitFor();
  return sheet;
}

/** The Export sheet after a report, with the names of its files. */
async function exportSheet(at) {
  const sheet = await openExport(at);
  await button(sheet, "Report · PDF + PNG").click();
  await sheet.getByText(/^report_.*\.pdf$/).waitFor();
  await shot(at, "sheet-export");
  await closeSheet(at);
}

/** The Live page while a recording runs: the title bar has its most pills. */
async function recording(at) {
  await open(at, "Live");
  await button(await openExport(at), "Record").click();
  await closeSheet(at);
  await at.page.getByText(/^REC · /).waitFor();
  await liveShot(at, "live-recording", TOAST_GONE_MS);
  await button(await openExport(at), "Stop").click();
  await closeSheet(at);
  await at.page.getByText(/^REC · /).waitFor({ state: "detached" });
}

async function adjustSheet(at) {
  await open(at, "Live");
  await at.page.keyboard.press("a");
  await at.page.getByRole("dialog", { name: "Adjust" }).waitFor();
  await shot(at, "sheet-adjust");
  await closeSheet(at);
}

async function shortcutsSheet(at) {
  await at.page.keyboard.press("?");
  await at.page.getByRole("dialog", { name: "Keyboard shortcuts" }).waitFor();
  await shot(at, "shortcuts");
  await closeSheet(at);
}

async function tareSheet(at) {
  await open(at, "Sensors");
  await button(at.page, "Edit tare").first().click();
  await at.page.getByRole("dialog", { name: "Tare · Sensor 1" }).waitFor();
  await shot(at, "tare");
  await closeSheet(at);
}

/** The sheets with every sensor side by side, opened from the Sensors card of the Live page. */
async function allSensorsSheets(at) {
  await open(at, "Live");
  const card = at.page.getByRole("region", { name: "Sensors", exact: true });
  await button(card, "Raw values").click();
  await at.page.getByRole("dialog", { name: "Raw values" }).waitFor();
  await shot(at, "sheet-raw");
  await closeSheet(at);
  await button(card, "Tare").click();
  const tare = at.page.getByRole("dialog", { name: "Tare", exact: true });
  await tare.waitFor();
  await button(tare, "S2 R1 C6").click();
  await shot(at, "sheet-tare-all");
  // The box of the picked zone has the focus and keeps Escape for its text.
  await button(tare, "Close").click();
  await tare.waitFor({ state: "hidden" });
}

/** The raw distances of the first sensor, its card scrolled into view. */
async function rawValues(at) {
  await open(at, "Sensors");
  const raw = button(at.page, "Raw values").first();
  await raw.click();
  await raw.evaluate((el) => el.closest("section").scrollIntoView({ block: "start" }));
  await shot(at, "sensors-raw");
  await raw.click();
}

/** The 3D view of the Live page after a drag of `dx`, `dy` px, then back in its first view. */
async function turned3D(at, name, dx, dy) {
  const { page } = at;
  await open(at, "Live");
  const box = await page.locator("canvas[data-snapshot]").boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 12 });
  await page.mouse.up();
  await shot(at, name);
  await button(page, "Reset view").click();
}

async function maximised3D(at) {
  await open(at, "Live");
  await button(at.page, "Maximise Belt in 3D").click();
  await shot(at, "3d");
  for (const layer of ["Mesh", "Coverage"]) {
    const toggle = at.page.getByRole("button", { name: new RegExp(`^${layer}`) });
    await toggle.click();
    await shot(at, `3d-no-${layer.toLowerCase()}`);
    await toggle.click();
  }
  await button(at.page, "Restore").click();
}

/** Types a wander limit (mm) on the Settings page; gives back the one before. */
async function wanderLimit(at, mm) {
  await open(at, "Settings");
  const field = at.page.getByLabel(/^Wander limit/);
  const before = await field.inputValue();
  await field.fill(mm);
  await field.press("Enter");
  await open(at, "Live");
  return before;
}

/** The Live page while the load lies outside the wander limit: the simulated load is always more than 1 mm off. */
async function wander(at, name = "live-wander") {
  const warning = at.page.getByRole("region", { name: "From above" }).getByRole("status").filter({ hasText: "BELT WANDER" });
  const before = await wanderLimit(at, "1");
  await warning.waitFor();
  await liveShot(at, name, TOAST_GONE_MS);
  await wanderLimit(at, before);
  await warning.waitFor({ state: "detached" });
}

/** A warning as it begins: a typed belt speed of 0 is none. Taken while its toast is up. */
async function noSpeed(at) {
  const { page } = at;
  await open(at, "Live");
  await button(page, "Speed settings").click();
  const speed = page.getByLabel(/^BELT SPEED/);
  await speed.fill("0");
  await speed.press("Enter");
  await page.keyboard.press("Escape");
  await page.getByRole("status").filter({ hasText: "BELT SPEED NOT SET" }).first().waitFor();
  await liveShot(at, "no-speed", WARNING_MS);
}

/** The buttons of the Settings page win over the system's colour scheme. */
async function chosenTheme({ page, theme }) {
  const inForce = (t) => page.waitForFunction((want) => document.documentElement.dataset.theme === want, t);
  await inForce(theme);
  await open({ page }, "Settings");
  const other = theme === "dark" ? "light" : "dark";
  for (const t of [other, theme]) {
    await button(page, t === "dark" ? "Dark" : "Light").click();
    await inForce(t);
  }
}

const browser = await chromium.launch({
  executablePath: existsSync(CHROMIUM) ? CHROMIUM : undefined,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
let failure = null;
try {
  for (const theme of ["dark", "light"]) {
    const context = await browser.newContext({ colorScheme: theme, viewport: FULL, deviceScaleFactor: 1 });
    const page = await context.newPage();
    watch(page);
    const at = { page, theme };
    await page.goto(url);
    const titles = await pageTitles(at);
    for (const title of titles) {
      if (title.startsWith("Data")) await dataPage(at);
      else if (title.startsWith("History")) await historyPage(at);
      else await plainPage(at, title);
    }
    for (const title of ["Sensors", "History", "Alerts", "Settings"]) await pageEnd(at, title);
    for (const name of ["history", "alerts"]) await pageWindow(at, name);
    await pageWindow(at, "history", SMALLEST_PAGE_WINDOW);
    await turned3D(at, "3d-turned", -300, 80);
    await turned3D(at, "3d-sideways", -300, 0);
    await rawValues(at);
    await tareSheet(at);
    await allSensorsSheets(at);
    await connectionSheet(at);
    await exportSheet(at);
    await adjustSheet(at);
    await shortcutsSheet(at);
    await maximised3D(at);

    await page.setViewportSize(SMALLEST);
    for (const title of titles) await plainPage(at, title);
    await adjustSheet(at);
    await recording(at);
    await wander(at);

    await page.setViewportSize(SCALED);
    await plainPage(at, "Live");
    await wander(at);

    await page.setViewportSize(FULL);
    await wander(at);
    await noSpeed(at);
    await wander(at, "no-speed-wander");
    await page.setViewportSize(SCALED);
    await liveShot(at, "no-speed");
    await wander(at, "no-speed-wander");
    await page.setViewportSize(SMALLEST);
    await liveShot(at, "no-speed");
    await page.setViewportSize(FULL);
    await chosenTheme(at);
    await context.close();
  }
} catch (e) {
  // What the page said before it stopped is told first: it often is the reason.
  failure = e;
} finally {
  await browser.close();
}

console.log(`${requests.size} addresses asked for, all told`);
if (foreign.size) console.error(["requests outside the page's origin:", ...foreign].join("\n  "));
if (errors.length) console.error(["errors:", ...errors].join("\n  "));
if (misfits.length) console.error(["the Live page does not fit:", ...misfits].join("\n  "));
if (failure) console.error(failure);
process.exit(failure || misfits.length || foreign.size || errors.length ? 1 : 0);
