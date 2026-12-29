/**
 * Automated Enemy Down startup readiness (no tab share dialog).
 */
import { launchBrowserSession } from './lib/browser-session.js';
import { waitForGameReady } from './lib/game-readiness.js';

const gameUrl = process.env.GAMEPILOT_P21_URL || 'http://localhost:5173/';

const launch = await launchBrowserSession({
  width: 1280,
  height: 720,
  gameUrl,
  outDir: '.',
  headless: true,
  injectHumanInput: true,
});

const t0 = Date.now();
const readiness = await waitForGameReady(launch.page, {
  requireFixture: false,
  timeoutMs: 45_000,
  onProgress: (m) => console.log(m),
});

const screen = await launch.page.evaluate(() => window.game?.state?.screen ?? null);
await launch.browser.close();

const ok =
  readiness.ready &&
  readiness.signal === 'game_state_screen' &&
  screen === 'title' &&
  readiness.waitedMs != null &&
  readiness.waitedMs >= 5000;

console.log(
  JSON.stringify(
    {
      ok,
      readinessMs: Date.now() - t0,
      readiness,
      screen,
    },
    null,
    2,
  ),
);
process.exitCode = ok ? 0 : 1;