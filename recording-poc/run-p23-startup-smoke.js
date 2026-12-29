/**
 * P2.3 — browser-only startup (no capture scripts) × 3 runs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { launchBrowserSession } from './lib/browser-session.js';
import { REPO_ROOT } from './lib/experience-session.js';

const URL = process.env.GAMEPILOT_P23_URL || 'http://localhost:5173/';
const OUT = path.join(REPO_ROOT, 'sessions', 'p23-startup-smoke');

async function pollScreen(page, seconds) {
  const rows = [];
  for (let i = 0; i < seconds; i++) {
    const row = await page.evaluate(() => ({
      screen: typeof window.game?.state?.screen === 'string' ? window.game.state.screen : null,
      hasCanvas: !!document.querySelector('#game-root canvas'),
    }));
    rows.push({ s: i, ...row });
    await page.waitForTimeout(1000);
  }
  const reachedTitle = rows.some((r) => r.screen === 'title');
  const reachedPastSplash = rows.some((r) => r.screen && r.screen !== 'splash');
  return { rows, reachedTitle, reachedPastSplash };
}

const results = { url: URL, ranAt: new Date().toISOString(), runs: [] };

for (let run = 1; run <= 3; run++) {
  const outDir = path.join(OUT, `run-${run}`);
  fs.mkdirSync(outDir, { recursive: true });
  const launch = await launchBrowserSession({
    width: 1280,
    height: 720,
    gameUrl: URL,
    outDir,
    headless: true,
    injectTabCapture: false,
    injectHumanInput: false,
  });
  const stats = await pollScreen(launch.page, 12);
  await launch.browser.close();
  results.runs.push({ run, ...stats, pass: stats.reachedPastSplash });
  console.log(`run ${run}: pastSplash=${stats.reachedPastSplash} title=${stats.reachedTitle}`);
}

results.allPass = results.runs.every((r) => r.pass);
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
process.exitCode = results.allPass ? 0 : 1;