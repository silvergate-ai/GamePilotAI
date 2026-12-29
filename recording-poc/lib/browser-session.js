import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { GAMEPILOT_AV_PAGE_API } from './av-page-api.js';
import { HUMAN_INPUT_PAGE_API } from './human-input-page-api.js';

/**
 * @param {{
 *   width: number;
 *   height: number;
 *   gameUrl: string;
 *   outDir: string;
 *   recordPlaywrightVideo?: boolean;
 *   headless?: boolean;
 *   requireFixture?: boolean;
 *   injectTabCapture?: boolean;
 *   injectHumanInput?: boolean;
 *   extraArgs?: string[];
 * }} opts
 */
export async function launchBrowserSession(opts) {
  const {
    width,
    height,
    gameUrl,
    outDir,
    recordPlaywrightVideo = false,
    headless = false,
    requireFixture = false,
    injectTabCapture = false,
    injectHumanInput = false,
    extraArgs = [],
  } = opts;

  fs.mkdirSync(outDir, { recursive: true });

  const launchArgs = [
    '--autoplay-policy=no-user-gesture-required',
    '--disable-dev-shm-usage',
    '--enable-usermedia-screen-capturing',
    '--allow-http-screen-capture',
    ...extraArgs,
  ];

  const browser = await chromium.launch({
    headless,
    args: launchArgs,
  });

  const contextOptions = {
    viewport: { width, height },
    deviceScaleFactor: 1,
    ignoreHTTPSErrors: true,
  };

  if (recordPlaywrightVideo) {
    contextOptions.recordVideo = {
      dir: outDir,
      size: { width, height },
    };
  }

  const context = await browser.newContext(contextOptions);
  if (injectTabCapture) {
    await context.addInitScript(GAMEPILOT_AV_PAGE_API);
  }
  if (injectHumanInput) {
    await context.addInitScript(HUMAN_INPUT_PAGE_API);
  }

  const page = await context.newPage();
  page.setDefaultTimeout(120_000);

  const sep = gameUrl.includes('?') ? '&' : '?';
  const url = requireFixture ? `${gameUrl}${sep}w=${width}&h=${height}` : gameUrl;
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  if (requireFixture) {
    await page.waitForFunction(() => window.GamePilotFixture != null, null, { timeout: 15000 });
    await page.evaluate(() => window.GamePilotFixture.resumeAudio());
  }

  return { browser, context, page };
}

/**
 * Install tab/canvas A/V API on loaded frames (and future navigations). Human input uses launch-time init.
 * @param {import('playwright').BrowserContext} context
 * @param {import('playwright').Page} page
 */
export async function installCaptureApis(context, page) {
  await context.addInitScript(GAMEPILOT_AV_PAGE_API);
  for (const frame of page.frames()) {
    try {
      const hasAv = await frame.evaluate(() => !!window.GamePilotAv);
      if (!hasAv) await frame.addScriptTag({ content: GAMEPILOT_AV_PAGE_API });
    } catch {
      /* cross-origin frame */
    }
  }
}

/**
 * Ensure GamePilotInput exists in every reachable frame (init script + late frames).
 * @param {import('playwright').BrowserContext} context
 * @param {import('playwright').Page} page
 */
export async function ensureHumanInputInAllFrames(context, page) {
  await context.addInitScript(HUMAN_INPUT_PAGE_API);
  for (const frame of page.frames()) {
    try {
      const has = await frame.evaluate(() => !!window.GamePilotInput);
      if (!has) await frame.addScriptTag({ content: HUMAN_INPUT_PAGE_API });
    } catch {
      /* cross-origin frame */
    }
  }
}

/** @deprecated Use launchBrowserSession */
export async function launchGameSession(opts) {
  return launchBrowserSession({
    ...opts,
    gameUrl: opts.fixtureUrl,
    requireFixture: true,
  });
}

/**
 * @param {import('playwright').Page} page
 * @param {import('./action-log.js').ActionLog} log
 * @param {number} durationMs
 */
export async function runAutomationScript(page, log, durationMs) {
  const start = Date.now();
  log.log('automation_start', { durationMs });

  while (Date.now() - start < durationMs) {
    const phase = ((Date.now() - start) / 1000) % 8;
    if (phase < 2) {
      await page.keyboard.down('ArrowRight');
      await page.waitForTimeout(250);
      await page.keyboard.up('ArrowRight');
    } else if (phase < 4) {
      await page.keyboard.down('ArrowDown');
      await page.waitForTimeout(250);
      await page.keyboard.up('ArrowDown');
    } else if (phase < 6) {
      await page.mouse.click(200 + Math.random() * 100, 200 + Math.random() * 100);
    } else {
      await page.keyboard.press('ArrowLeft');
    }
    const state = await page.evaluate(() => window.GamePilotFixture?.getState?.() ?? null);
    log.log('automation_tick', { phase, state });
    await page.waitForTimeout(400);
  }

  log.log('automation_end');
}

/**
 * Light automation for third-party canvas games (no fixture API).
 * @param {import('playwright').Page} page
 * @param {import('./action-log.js').ActionLog} log
 * @param {number} durationMs
 * @param {{ width?: number; height?: number }} [viewport]
 */
export async function runExternalGameAutomation(page, log, durationMs, viewport = {}) {
  const w = viewport.width ?? 1280;
  const h = viewport.height ?? 720;
  const start = Date.now();
  log.log('automation_start', { durationMs, mode: 'external' });

  await page.waitForTimeout(2000);
  for (const yRatio of [0.62, 0.55, 0.5]) {
    await page.mouse.click(w / 2, h * yRatio);
    log.log('automation_click', { x: w / 2, y: h * yRatio, purpose: 'title_unlock_or_start' });
    await page.waitForTimeout(900);
  }

  while (Date.now() - start < durationMs) {
    const phase = ((Date.now() - start) / 1000) % 6;
    if (phase < 2) {
      await page.keyboard.down('ArrowRight');
      await page.waitForTimeout(200);
      await page.keyboard.up('ArrowRight');
    } else if (phase < 4) {
      await page.keyboard.press('Space');
    } else {
      await page.keyboard.down('ArrowLeft');
      await page.waitForTimeout(200);
      await page.keyboard.up('ArrowLeft');
    }
    log.log('automation_tick', { phase, mode: 'external' });
    await page.waitForTimeout(450);
  }
  log.log('automation_end');
}

/**
 * @param {import('playwright').Page} page
 * @param {string} screenshotPath
 */
export async function captureGameplayScreenshot(page, screenshotPath) {
  await page.screenshot({ path: screenshotPath, type: 'png' });
}

/**
 * @param {import('playwright').Browser} browser
 * @param {import('playwright').BrowserContext} context
 */
export async function closeBrowserSafe(browser, context) {
  try {
    await context.close();
  } catch {
    /* ignore */
  }
  try {
    await browser.close();
  } catch {
    /* ignore */
  }
}