/**
 * P2.2 flicker isolation — Enemy Down, headed Playwright.
 * Compares live canvas stability with/without Playwright page.screenshot spam.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowserSession } from './lib/browser-session.js';
import { takeObservationScreenshot } from './lib/observation-capture.js';
import { waitForGameReady } from './lib/game-readiness.js';
import { REPO_ROOT } from './lib/experience-session.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(REPO_ROOT, 'sessions', 'p22-flicker-investigation');
const URL = process.env.GAMEPILOT_P22_URL || 'http://localhost:5173/';

async function measureStability(page, seconds, screenshotBurst = false) {
  const samples = [];
  for (let i = 0; i < seconds; i++) {
    if (screenshotBurst) {
      for (let k = 0; k < 5; k++) {
        try {
          await takeObservationScreenshot(page, OUT, `burst-${Date.now()}-${k}`);
        } catch {
          /* ignore */
        }
      }
    }
    const snap = await page.evaluate(async () => {
      const canvas = document.querySelector('#game-root canvas');
      if (!canvas) return { hasCanvas: false, pixelDelta: 0, screen: window.game?.state?.screen };
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      if (!gl) return { hasCanvas: true, pixelDelta: -1, screen: window.game?.state?.screen };
      const w = 16;
      const h = 16;
      const b1 = new Uint8Array(w * h * 4);
      const b2 = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b1);
      await new Promise((r) => setTimeout(r, 50));
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b2);
      let d = 0;
      for (let j = 0; j < b1.length; j++) if (b1[j] !== b2[j]) d++;
      return { hasCanvas: true, pixelDelta: d, screen: window.game?.state?.screen };
    });
    samples.push({ second: i, ...snap });
    await page.waitForTimeout(1000);
  }
  const lowMotion = samples.filter((s) => s.pixelDelta >= 0 && s.pixelDelta < 8).length;
  return { samples, lowMotionRatio: lowMotion / samples.length };
}

async function runScenario(id, opts) {
  fs.mkdirSync(OUT, { recursive: true });
  const launch = await launchBrowserSession({
    width: 1280,
    height: 720,
    gameUrl: URL,
    outDir: OUT,
    headless: false,
    injectTabCapture: opts.tabCapture,
    injectHumanInput: opts.humanInput,
  });
  await waitForGameReady(launch.page, { requireFixture: false, timeoutMs: 60_000 });
  await launch.page.keyboard.press('Enter');
  await launch.page.waitForTimeout(4000);
  const stats = await measureStability(launch.page, opts.seconds ?? 12, opts.screenshotBurst);
  await launch.browser.close();
  return { id, ...stats };
}

const results = { ranAt: new Date().toISOString(), url: URL, scenarios: [] };
results.scenarios.push(await runScenario('B_headed_no_capture', { seconds: 10 }));
results.scenarios.push(await runScenario('E_screenshot_burst', { seconds: 10, screenshotBurst: true }));
results.scenarios.push(
  await runScenario('F_teach_instrumentation_no_burst', {
    seconds: 10,
    humanInput: true,
    tabCapture: false,
  }),
);

fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
console.log('Wrote', path.join(OUT, 'results.json'));
for (const s of results.scenarios) {
  console.log(s.id, 'lowMotionRatio', s.lowMotionRatio.toFixed(2));
}