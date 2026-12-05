#!/usr/bin/env node
/*
 * Captures the Zoom Marketplace listing screenshots at exactly 1200 x 780 px
 * (Zoom's required resolution) into docs/marketplace/.
 *
 * Every screen uses the built-in practice event and the guide's Zoom pairing
 * demo, so no Supabase project, event credentials, or Zoom client is needed and
 * no real data can appear in a screenshot.
 *
 *   npm run build && npm start          # in one terminal (or `npm run dev`)
 *   npm run marketplace:screenshots     # in another
 *
 * BASE_URL overrides the target, e.g. BASE_URL=https://timer.leadership1-jl.com.
 * First run only: `npx playwright install chromium`.
 */
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const OUT_DIR = fileURLToPath(new URL("../docs/marketplace/", import.meta.url));
const WIDTH = 1200;
const HEIGHT = 780;

// Next's development badge is not part of the product.
const HIDE_DEV_CHROME = "nextjs-portal { display: none !important; }";

async function open(page, path) {
  await page.goto(`${BASE_URL}${path}`, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: HIDE_DEV_CHROME });
}

async function shot(page, name) {
  await page.waitForTimeout(400); // let transitions settle
  const path = `${OUT_DIR}${name}.png`;
  await page.screenshot({ path });
  const png = await readFile(path);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (width !== WIDTH || height !== HEIGHT) {
    throw new Error(`${name}.png is ${width}x${height}, expected ${WIDTH}x${HEIGHT}`);
  }
  console.log(`saved docs/marketplace/${name}.png (${width}x${height})`);
}

/** The practice event minus the guide's lesson banner, so it reads as the product. */
async function openPracticeControlRoom(page) {
  await open(page, "/guide/practice");
  await page.getByRole("button", { name: "Skip guidance" }).click();
  await page.getByRole("link", { name: "All lessons" }).evaluate((link) => {
    link.closest("section")?.style.setProperty("display", "none");
  });
  await page.getByRole("button", { name: "Start timer" }).first().click();
}

const screens = [
  {
    name: "01-control-room",
    async capture(page) {
      await openPracticeControlRoom(page);
      await page.waitForTimeout(2200);
      await page.evaluate(() => window.scrollTo(0, 0));
    },
  },
  {
    name: "02-speaker-view",
    async capture(page) {
      await openPracticeControlRoom(page);
      await page.waitForTimeout(1200);
      await page.getByRole("link", { name: "Open speaker view" }).click();
      await page.getByRole("dialog").waitFor();
    },
  },
  {
    name: "03-zoom-connection",
    async capture(page) {
      await open(page, "/guide/zoom");
      const demo = page.getByRole("region", { name: "Zoom pairing practice" });
      await demo.getByRole("button", { name: "Copy Zoom code" }).click();
      await demo.getByRole("button", { name: "Paste sample code" }).click();
      await demo.getByRole("button", { name: "Connect", exact: true }).click();
      await demo.getByRole("button", { name: "Sync to Zoom" }).click();
      await demo.getByRole("button", { name: "Start timer" }).click();
      await page.waitForTimeout(1200);
      // Put the demo just below the sticky header.
      await demo.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 96));
    },
  },
];

await mkdir(OUT_DIR, { recursive: true });
const browser = await chromium.launch();
try {
  for (const screen of screens) {
    const context = await browser.newContext({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 1,
      locale: "en-US",
      reducedMotion: "reduce",
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const page = await context.newPage();
    await screen.capture(page);
    await shot(page, screen.name);
    await context.close();
  }
} finally {
  await browser.close();
}
