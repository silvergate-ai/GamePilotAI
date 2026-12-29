/**
 * P2.1 startup comparison — Enemy Down at localhost (no game source changes).
 * Writes sessions/p21-investigation/comparison.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchBrowserSession } from './lib/browser-session.js';
import { GAMEPILOT_AV_PAGE_API } from './lib/av-page-api.js';
import { HUMAN_INPUT_PAGE_API } from './lib/human-input-page-api.js';
import { waitForGameReady } from './lib/game-readiness.js';
import { REPO_ROOT } from './lib/experience-session.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(REPO_ROOT, 'sessions', 'p21-investigation');
const GAME_URL = process.env.GAMEPILOT_P21_URL || 'http://localhost:5173/';

async function samplePage(page, seconds = 20) {
  const samples = [];
  const consoleErrors = [];
  const failedRequests = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror:${e.message}`));
  page.on('requestfailed', (r) => failedRequests.push({ url: r.url(), err: r.failure()?.errorText }));

  const t0 = Date.now();
  for (let i = 0; i < seconds; i++) {
    const snap = await page.evaluate(() => {
      const canvas = document.querySelector('#game-root canvas');
      return {
        t: Date.now(),
        hasCanvas: !!canvas,
        canvas: canvas ? { w: canvas.width, h: canvas.height } : null,
        bodyTextHead: (document.body?.innerText || '').slice(0, 120),
      };
    });
    samples.push({ elapsedMs: Date.now() - t0, ...snap });
    await page.waitForTimeout(1000);
  }
  return { samples, consoleErrors, failedRequests };
}

async function scenarioB() {
  const browser = await chromium.launch({ headless: false, args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.goto(GAME_URL, { waitUntil: 'domcontentloaded' });
  const metrics = await samplePage(page, 22);
  await browser.close();
  return { id: 'B_playwright_headed_no_recording', ...metrics };
}

async function scenarioC() {
  const browser = await chromium.launch({
    headless: false,
    args: ['--autoplay-policy=no-user-gesture-required', '--enable-usermedia-screen-capturing', '--allow-http-screen-capture'],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript(GAMEPILOT_AV_PAGE_API);
  const page = await context.newPage();
  await page.goto(GAME_URL, { waitUntil: 'domcontentloaded' });
  await waitForGameReady(page, { requireFixture: false, timeoutMs: 60_000 });
  await page.evaluate(async () => {
    await window.GamePilotAv.startTabCapture(30);
  });
  const metrics = await samplePage(page, 15);
  try {
    await page.evaluate(() => window.GamePilotAv.stopActive());
  } catch {
    /* ignore */
  }
  await browser.close();
  return { id: 'C_playwright_tab_capture_after_ready', ...metrics };
}

async function scenarioD() {
  const sessionDir = path.join(OUT_DIR, 'D-teach-sim');
  fs.mkdirSync(sessionDir, { recursive: true });
  const launch = await launchBrowserSession({
    width: 1280,
    height: 720,
    gameUrl: GAME_URL,
    outDir: sessionDir,
    headless: false,
    injectTabCapture: true,
    injectHumanInput: true,
  });
  const readiness = await waitForGameReady(launch.page, { requireFixture: false, timeoutMs: 90_000 });
  await launch.page.evaluate(async () => window.GamePilotAv.startTabCapture(30));
  const metrics = await samplePage(launch.page, 15);
  try {
    await launch.page.evaluate(() => window.GamePilotAv.stopActive());
  } catch {
    /* ignore */
  }
  await launch.browser.close();
  return { id: 'D_teach_mode_stack_after_ready', readiness, ...metrics };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const results = {
    gameUrl: GAME_URL,
    ranAt: new Date().toISOString(),
    note: 'Scenario A (normal Chrome) must be observed manually in a non-Playwright window.',
    scenarios: [],
  };

  console.log('B: Playwright headed, no recording…');
  results.scenarios.push(await scenarioB());
  if (process.env.P21_RUN_TAB_SCENARIOS === '1') {
    console.log('C: Tab capture after game ready (requires share approval)…');
    results.scenarios.push(await scenarioC());
    console.log('D: Full inject stack after game ready…');
    results.scenarios.push(await scenarioD());
  } else {
    results.skipped = ['C_playwright_tab_capture_after_ready', 'D_teach_mode_stack_after_ready'];
  }

  for (const s of results.scenarios) {
    const last = s.samples?.[s.samples.length - 1];
    s.summary = {
      menuTextSeen: s.samples?.some((x) => /NEW GAME/i.test(x.bodyTextHead || '')) ?? false,
      finalCanvas: last?.canvas ?? null,
      consoleErrorCount: s.consoleErrors?.length ?? 0,
      failedRequestCount: s.failedRequests?.length ?? 0,
    };
  }

  const outPath = path.join(OUT_DIR, 'comparison.json');
  fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
  console.log(`Wrote ${outPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});